import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { serverModuleLoader } from "./server-module-loader.mjs";

const sections = { bookings: "bookings", enquiries: "bookings", trips: "bookings", drivers: "drivers", vehicles: "vehicles", payments: "payments" };
const routes = Object.entries(sections).flatMap(([section, view]) => [
  ["/admin/" + section, "/admin/cab-operations?view=" + view],
  ["/admin/" + section + "/legacy-record", "/admin/cab-operations?view=" + view],
]);
routes.push(["/admin/cabs", "/admin/cab-operations"], ["/admin/cabs/legacy-record", "/admin/cab-operations"]);
function redirectTarget(route) {
  const file = "src/app" + route.replace("/legacy-record", "/[id]") + "/page.tsx";
  const compiled = ts.transpileModule(readFileSync(file, "utf8"), {
    fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const compiledModule = { exports: {} };
  const sentinel = Symbol("redirect");
  let target;
  new Function("require", "module", "exports", compiled)(name => {
    assert.equal(name, "next/navigation", "Legacy alias must only navigate, never load demo records or mutate data");
    return { redirect: url => { target = url; throw sentinel; } };
  }, compiledModule, compiledModule.exports);
  assert.throws(() => compiledModule.exports.default(), error => error === sentinel);
  return target;
}
for (const [route, target] of routes) assert.equal(redirectTarget(route), target, route);
console.log("PASS all 14 legacy list/detail entry points redirect to existing operational sections.");

const shell = readFileSync("src/components/admin/AdminShell.tsx", "utf8");
const navigation = ts.createSourceFile("AdminShell.tsx", shell, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let operational, demos;
function inspect(node) {
  if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && ["operational", "demos"].includes(node.name.text)) {
    const declaration = node.initializer;
    assert(declaration && ts.isAsExpression(declaration) && ts.isArrayLiteralExpression(declaration.expression));
    const keys = declaration.expression.elements.map(row => { assert(ts.isArrayLiteralExpression(row)); return row.elements[0].text; });
    if (node.name.text === "operational") operational = keys; else demos = keys;
  }
  ts.forEachChild(node, inspect);
}
inspect(navigation);
for (const section of ["bookings", "drivers", "vehicles", "payments", "tracking"]) assert(operational.includes(section));
for (const section of Object.keys(sections)) assert(!demos.includes(section), section + " must not be a demo shortcut");
assert(demos.includes("packages"), "Other labelled travel previews remain available");
assert(shell.includes("/admin/cab-operations?view="));
assert(shell.includes("Demo module") && shell.includes("not connected to MySQL"));
assert(shell.includes("AdminSessionProvider"), "Existing session wrapper retained");

let valid = false;
const { proxy } = serverModuleLoader({
  "@/lib/cab/security": { validateAdminSession: async token => valid && token === "isolated-session" },
  "next/server": { NextResponse: { next: () => new Response(null, { status: 200 }), redirect: url => Response.redirect(url, 307) } },
})("src/proxy");
for (const [route] of [...routes, ["/admin/cab-operations"]]) {
  const request = { url: "https://navigation.invalid" + route, nextUrl: new URL("https://navigation.invalid" + route), cookies: { get: () => valid ? { value: "isolated-session" } : undefined } };
  valid = false;
  const denied = await proxy(request);
  assert.equal(denied.status, 307);
  assert.equal(new URL(denied.headers.get("location")).pathname, "/admin/login");
  valid = true;
  assert.equal((await proxy(request)).status, 200);
}
console.log("PASS sidebar uses real cab sections; labelled unrelated demos retained; every alias and target remains behind the existing admin proxy.");

const workspace = readFileSync("src/components/cabs/CabOperationsWorkspace.tsx", "utf8");
const bookings = readFileSync("src/components/cabs/OperationalBookings.tsx", "utf8");
assert(workspace.includes('"admin/bootstrap"') && workspace.includes('"admin"'));
assert(bookings.includes("'admin/operations-bookings?"));
assert(bookings.includes("'admin/operations-bookings/'"));
const commercial = readFileSync("src/lib/cab/commercial-api.ts", "utf8");
assert(commercial.includes('route==="admin/bootstrap"') && commercial.includes('"operations-bookings"'));
assert(commercial.includes('requireCabPermission("read")'));
console.log("PASS real workspace retains existing bootstrap, SQL booking list/detail API and server read permission.");

if (process.argv.includes("--mysql-readonly")) {
  const { default: dotenv } = await import("dotenv");
  const { default: mysql } = await import("mysql2/promise");
  const config = { ...dotenv.parse(readFileSync(".env.development")), ...dotenv.parse(readFileSync(".env.local")) };
  assert(["localhost", "127.0.0.1"].includes(config.DB_HOST) && config.DB_NAME?.endsWith("_dev"), "Read-only integration check requires the local development database");
  const pool = mysql.createPool({ host: config.DB_HOST, port: Number(config.DB_PORT || 3306), user: config.DB_USER, password: config.DB_PASSWORD, database: config.DB_NAME, timezone: "Z" });
  const read = method => (sql, args) => { assert(/^\s*SELECT\b/i.test(sql), "Only SELECT is permitted"); return pool[method](sql, args); };
  try {
    const query = serverModuleLoader({ "@/lib/db": { getDatabasePool: () => ({ execute: read("execute"), query: read("query") }) } })("src/lib/cab/operations-query");
    const result = await query.queryBookings(new URLSearchParams({ size: "1" }));
    const [counts] = await pool.query("SELECT COUNT(*) total FROM bookings");
    assert.equal(result.total, Number(counts[0].total));
    if (result.items.length) {
      const detail = await query.operationalBooking(result.items[0].id);
      assert.equal(detail.id, result.items[0].id);
    }
    console.log("PASS existing operational query functions read the actual local MySQL booking count and existing booking detail. No rows were written.");
  } finally { await pool.end(); }
}
