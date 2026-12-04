// Typed API schema for the mobile apps. Preferred: generate from a running backend
// (API_URL=http://localhost:4000 npm run api:sync). Fallback: copy the web app's generated schema.
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "packages", "shared", "src", "api", "schema.d.ts");
mkdirSync(dirname(out), { recursive: true });

if (process.env.API_URL) {
  const r = spawnSync("npx", ["openapi-typescript", `${process.env.API_URL.replace(/\/+$/, "")}/api/docs-json`, "-o", out], {
    stdio: "inherit",
    cwd: root,
  });
  process.exit(r.status ?? 1);
}
cpSync(join(root, "..", "frontend", "src", "lib", "api", "schema.d.ts"), out);
console.log(`sync-api-schema: copied the web schema -> ${out} (set API_URL to regenerate from a backend)`);
