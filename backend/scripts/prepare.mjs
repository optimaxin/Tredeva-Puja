// `npm install` hook: installs Husky git hooks only when inside a git work tree.
// No-op (exit 0) when there is no git repo (e.g. today, in Docker builds, in CI tarballs).
// Husky must run from the git root, which may be the parent of backend/ in the monorepo.
import { spawnSync } from 'node:child_process';
import { relative, resolve } from 'node:path';

const top = spawnSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' });
if (top.status === 0 && !process.env.CI && process.env.HUSKY !== '0') {
  const root = top.stdout.trim();
  const hooksDir = relative(root, resolve(import.meta.dirname, '..', '.husky'));
  const husky = resolve(import.meta.dirname, '..', 'node_modules', '.bin', 'husky');
  // Failure to install hooks must never fail `npm install`, so the status is ignored.
  spawnSync(husky, [hooksDir], { cwd: root, stdio: 'inherit' });
}
