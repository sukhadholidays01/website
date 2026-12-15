import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";

type Result = { success: boolean; httpStatus: number | null; ip: string | null; durationMs: number };
let nextAllowed = 0;

// Temporary operational endpoint. No customer/admin secrets or workflows involved.
export async function diagnoseGeoapifyOutboundIp(request: Request): Promise<Response> {
  const started = Date.now();
  const result: Result = { success: false, httpStatus: null, ip: null, durationMs: 0 };
  const reply = (status: number) => Response.json({ ...result, durationMs: Math.max(0, Date.now() - started) }, {
    status, headers: { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" },
  });
  const secret = process.env.CAB_GEOAPIFY_IP_TEST_SECRET;
  if (!secret || !/^[A-Za-z0-9_-]{32,256}$/.test(secret)) return reply(404);
  const supplied = request.headers.get("authorization")?.match(/^Bearer ([A-Za-z0-9_-]{32,256})$/)?.[1];
  const digest = (value: string) => createHash("sha256").update(value).digest();
  if (!supplied || !timingSafeEqual(digest(supplied), digest(secret))) return reply(403);
  if (request.method !== "POST") return reply(405);
  const key = process.env.CAB_GEOAPIFY_IP_TEST_KEY;
  if (!key || !/^[A-Za-z0-9_-]{1,256}$/.test(key)) return reply(503);
  if (Date.now() < nextAllowed) return reply(429);
  nextAllowed = Date.now() + 60000; // Per-process, no automatic retries.
  try {
    const url = new URL("https://api.geoapify.com/v1/ipinfo");
    url.searchParams.set("apiKey", key);
    // No ip parameter or forwarded client headers: observe this backend's egress.
    const response = await fetch(url, { method: "GET", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(8000) });
    result.httpStatus = response.status;
    if (!response.ok) return reply(502);
    const body: unknown = await response.json();
    if (!body || typeof body !== "object" || !("ip" in body) || typeof body.ip !== "string" || !isIP(body.ip)) return reply(502);
    result.success = true;
    result.ip = body.ip;
    return reply(200);
  } catch {
    // Never log raw errors, provider bodies, URLs, keys, headers or client data.
    return reply(502);
  }
}
