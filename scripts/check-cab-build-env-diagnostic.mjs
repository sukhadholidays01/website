import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { diagnoseCabBuildEnv } from './diagnose-cab-build-env.mjs';

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cab-env-diagnostic-'));
const secret = 'DO_NOT_PRINT_CREDENTIAL_OR_ENV_VALUE';
try {
  fs.writeFileSync(path.join(directory, 'package.json'), JSON.stringify({ name: 'sukhd-holidays' }));
  fs.writeFileSync(path.join(directory, '.env'), `CAB_STORAGE_MODE=mysql\nPRIVATE_KEY=${secret}`);
  for (const value of [undefined, '', 'mysql', 'MYSQL', ' mysql ', secret]) {
    const env = { PRIVATE_KEY: secret, CAB_SESSION_SECRET: secret, CAB_GEOAPIFY_SERVER_KEY: secret };
    if (value !== undefined) env.CAB_STORAGE_MODE = value;
    const child = spawnSync(process.execPath, [fileURLToPath(new URL('./diagnose-cab-build-env.mjs', import.meta.url))], { cwd: directory, env, encoding: 'utf8', windowsHide: true });
    assert.equal(child.status, 0, child.stderr);
    assert.equal(child.stderr, '');
    assert(!child.stdout.includes(secret));
    const output = JSON.parse(child.stdout);
    assert.deepEqual(output, { cabStorageModePresent: value !== undefined, cabStorageModeExactMysqlMatch: value === 'mysql', cwd: directory, expectedPackageJsonExists: true, gitRevision: null });
    assert.equal(Object.keys(output).length, 5, 'No extra environment fields');
  }
  fs.mkdirSync(path.join(directory, '.git', 'refs', 'heads'), { recursive: true });
  fs.writeFileSync(path.join(directory, '.git', 'HEAD'), 'ref: refs/heads/main');
  fs.writeFileSync(path.join(directory, '.git', 'refs', 'heads', 'main'), 'a'.repeat(40));
  assert.equal(diagnoseCabBuildEnv({}, directory).gitRevision, 'a'.repeat(40));
  fs.writeFileSync(path.join(directory, '.git', 'HEAD'), secret);
  assert.equal(diagnoseCabBuildEnv({}, directory).gitRevision, null);
  fs.writeFileSync(path.join(directory, '.git', 'HEAD'), 'ref: ../../.env');
  assert.equal(diagnoseCabBuildEnv({}, directory).gitRevision, null);
  fs.unlinkSync(path.join(directory, 'package.json'));
  assert.equal(diagnoseCabBuildEnv({}, directory).expectedPackageJsonExists, false);
} finally {
  const target = path.resolve(directory);
  assert.equal(path.dirname(target), path.resolve(os.tmpdir()));
  assert(path.basename(target).startsWith('cab-env-diagnostic-'));
  fs.rmSync(target, { recursive: true, force: true });
}
console.log('PASS diagnostic output allowlist, secret exclusion, no env-file loading, exact match, package check and safe local Git metadata');
