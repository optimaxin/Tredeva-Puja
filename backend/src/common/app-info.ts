import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Env } from '../config/env.schema.js';

export const APP_NAME = 'tredeva-puja-api';

/** APP_VERSION env wins (CI can set a git sha); otherwise package.json's version. */
export function resolveVersion(env: Env): string {
  if (env.APP_VERSION) return env.APP_VERSION;
  try {
    // dist/common/app-info.js and src/common/app-info.ts are both two levels below the package root.
    const pkg = JSON.parse(
      readFileSync(join(import.meta.dirname, '..', '..', 'package.json'), 'utf8'),
    ) as { version?: string };
    return pkg.version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
}
