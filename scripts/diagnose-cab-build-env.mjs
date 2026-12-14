// Temporary pre-loader diagnostic: deliberately does not load any .env files.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

function revision(cwd) {
  try {
    const git = path.join(cwd, '.git');
    // No commands, config, credentials, worktree indirection or symlinks.
    if (!fs.lstatSync(git).isDirectory() || fs.lstatSync(git).isSymbolicLink()) return null;
    const read = filename => {
      const relative = path.relative(git, filename);
      let current = git;
      for (const part of relative.split(path.sep)) {
        current = path.join(current, part);
        if (fs.lstatSync(current).isSymbolicLink()) return '';
      }
      if (fs.statSync(filename).size > 1024) return '';
      return fs.readFileSync(filename, 'utf8').trim();
    };
    const head = read(path.join(git, 'HEAD'));
    const hash = /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/i;
    if (hash.test(head)) return head;
    const ref = /^ref: (refs\/heads\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*)$/.exec(head);
    if (!ref) return null;
    const value = read(path.join(git, ...ref[1].split('/')));
    return hash.test(value) ? value : null;
  } catch { return null; } // ZIP deployments/packed refs need not expose a revision.
}

export function diagnoseCabBuildEnv(env, cwd) {
  let expectedPackageJsonExists = false;
  try {
    const file = path.join(cwd, 'package.json');
    expectedPackageJsonExists = fs.statSync(file).isFile() && JSON.parse(fs.readFileSync(file, 'utf8')).name === 'sukhd-holidays';
  } catch { /* Report a boolean only, never file contents or raw errors. */ }
  return {
    cabStorageModePresent: Object.hasOwn(env, 'CAB_STORAGE_MODE'),
    cabStorageModeExactMysqlMatch: env.CAB_STORAGE_MODE === 'mysql',
    cwd,
    expectedPackageJsonExists,
    gitRevision: revision(cwd),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(JSON.stringify(diagnoseCabBuildEnv(process.env, process.cwd())));
}
