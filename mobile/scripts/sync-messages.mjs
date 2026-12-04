// Copies the web app's message catalogues so web and mobile share one set of strings.
// The web file stays the source of truth; never edit the generated copies.
import { cpSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const from = process.env.MESSAGES_DIR ?? join(root, "..", "frontend", "messages");
const to = join(root, "packages", "shared", "src", "i18n", "generated");

if (!existsSync(from)) {
  console.error(`sync-messages: ${from} not found (set MESSAGES_DIR)`);
  process.exit(1);
}
mkdirSync(to, { recursive: true });
for (const locale of ["en", "hi"]) {
  cpSync(join(from, `${locale}.json`), join(to, `${locale}.json`));
}
console.log(`sync-messages: copied en.json, hi.json -> ${to}`);
