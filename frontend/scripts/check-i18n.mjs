#!/usr/bin/env node
/**
 * Hindi QA gate: en.json vs hi.json.
 *  - key parity (both directions)
 *  - non-empty values
 *  - ICU placeholder parity ({name}, {n, plural, ...} argument names and tags like <b>)
 *  - hi strings with no Devanagari (untranslated), unless allowlisted
 *  - hi identical to en, unless allowlisted
 *
 * Regional languages (src/i18n/locales.config.json, `complete: false`: mr gu bn ta te) are PARTIAL by design:
 * messages/<code>.json may hold any subset of the English keys, the rest falls back at runtime
 * (src/i18n/messages.ts). For those it checks: no key the English catalogue lacks, non-empty values,
 * placeholder parity, own-script text (via \p{Script=...}), not identical to English, and ICU plural
 * branches valid for that language (Intl.PluralRules) with a mandatory `other`. It prints coverage.
 * Exit 1 on any error. Allowlist: scripts/i18n-allowlist.json { "keys": [...], "values": [...] }.
 */
import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const load = (f) => JSON.parse(readFileSync(join(root, "messages", f), "utf8"));
const en = load("en.json");
const hi = load("hi.json");
const allow = existsSync(join(root, "scripts/i18n-allowlist.json"))
  ? JSON.parse(readFileSync(join(root, "scripts/i18n-allowlist.json"), "utf8"))
  : { keys: [], values: [] };
const allowKeys = (allow.keys ?? []).map((k) => new RegExp(k));
const allowValues = new Set(allow.values ?? []);

function flatten(o, p = "", out = {}) {
  for (const [k, v] of Object.entries(o)) {
    const key = p ? `${p}.${k}` : k;
    if (v && typeof v === "object") flatten(v, key, out);
    else out[key] = v;
  }
  return out;
}
const fe = flatten(en);
const fh = flatten(hi);

/** Argument names and rich-text tags used by an ICU message. */
function tokens(s) {
  const t = new Set();
  // argument names: {name} or {name, type...}
  for (const m of s.matchAll(/\{\s*([A-Za-z_][\w]*)\s*[,}]/g)) t.add(`{${m[1]}}`);
  for (const m of s.matchAll(/<\/?([A-Za-z][\w]*)>/g)) t.add(`<${m[1]}>`);
  // plural/select branch keywords
  for (const m of s.matchAll(/\b(plural|select|selectordinal)\b/g)) t.add(`#${m[1]}`);
  return t;
}

const errors = [];
const warnings = [];
const keyAllowed = (k) => allowKeys.some((r) => r.test(k));

for (const k of Object.keys(fe)) if (!(k in fh)) errors.push(`missing in hi: ${k}`);
for (const k of Object.keys(fh)) if (!(k in fe)) errors.push(`extra in hi: ${k}`);

for (const [k, ev] of Object.entries(fe)) {
  const hv = fh[k];
  if (hv === undefined) continue;
  if (typeof ev !== "string" || typeof hv !== "string") continue;
  if (ev.trim() === "") errors.push(`empty en: ${k}`);
  if (hv.trim() === "") {
    errors.push(`empty hi: ${k}`);
    continue;
  }
  const te = tokens(ev);
  const th = tokens(hv);
  const miss = [...te].filter((x) => !th.has(x));
  const extra = [...th].filter((x) => !te.has(x));
  if (miss.length || extra.length)
    errors.push(`placeholder mismatch ${k}: missing [${miss}] extra [${extra}]`);
  if (keyAllowed(k) || allowValues.has(ev)) continue;
  const literal = hv.replace(/\{\s*\w+\s*\}|<[^>]*>/g, "").trim();
  if (hv === ev) errors.push(`hi identical to en: ${k} = "${ev}"`);
  else if (literal && !/[ऀ-ॿ]/.test(literal))
    errors.push(`hi has no Devanagari: ${k} = "${hv}"`);
}

const total = Object.keys(fe).length;
console.log(`i18n: ${total} en keys, ${Object.keys(fh).length} hi keys`);

// ---- regional (partial) catalogues, driven by src/i18n/locales.config.json ----
const registry = JSON.parse(
  readFileSync(join(root, "src/i18n/locales.config.json"), "utf8"),
).locales;
for (const loc of registry.filter((l) => !l.complete)) {
  const file = join(root, "messages", `${loc.code}.json`);
  if (!existsSync(file)) {
    warnings.push(`${loc.code}: no catalogue file (language would show English only)`);
    continue;
  }
  const f = flatten(JSON.parse(readFileSync(file, "utf8")));
  const scriptRe = new RegExp(`\\p{Script=${loc.script}}`, "u");
  const cats = new Set(new Intl.PluralRules(loc.intl).resolvedOptions().pluralCategories);
  let n = 0;
  for (const [k, v] of Object.entries(f)) {
    n++;
    const ev = fe[k];
    if (ev === undefined) {
      errors.push(`${loc.code}: extra key not in en: ${k}`);
      continue;
    }
    if (typeof v !== "string" || typeof ev !== "string") continue;
    if (v.trim() === "") {
      errors.push(`${loc.code}: empty: ${k}`);
      continue;
    }
    const te = tokens(ev);
    const tl = tokens(v);
    const miss = [...te].filter((x) => !tl.has(x));
    const extra = [...tl].filter((x) => !te.has(x));
    if (miss.length || extra.length)
      errors.push(`${loc.code}: placeholder mismatch ${k}: missing [${miss}] extra [${extra}]`);
    // plural branches must be categories this language has (or exact =N), and include `other`
    if (/\bplural\b/.test(v)) {
      const branches = [...v.matchAll(/(?:^|[\s,}])(zero|one|two|few|many|other|=\d+)\s*\{/g)].map((m) => m[1]);
      for (const b of branches)
        if (!b.startsWith("=") && !cats.has(b))
          errors.push(`${loc.code}: plural branch "${b}" is not a ${loc.code} category (${[...cats]}): ${k}`);
      if (!branches.includes("other")) errors.push(`${loc.code}: plural without "other": ${k}`);
    }
    if (keyAllowed(k) || allowValues.has(ev)) continue;
    const literal = v.replace(/\{\s*\w+\s*\}|<[^>]*>/g, "").trim();
    if (v === ev) errors.push(`${loc.code}: identical to en: ${k} = "${ev}"`);
    else if (literal && !scriptRe.test(literal))
      errors.push(`${loc.code}: no ${loc.script} text: ${k} = "${v}"`);
  }
  const pct = ((n / total) * 100).toFixed(1);
  console.log(`i18n: ${loc.code} (${loc.script}) ${n}/${total} keys (${pct}%) - model-drafted, see docs/i18n-review.md`);
}

for (const w of warnings) console.warn(`warn: ${w}`);
if (errors.length) {
  for (const e of errors) console.error(`error: ${e}`);
  console.error(`i18n:check failed with ${errors.length} problem(s)`);
  process.exit(1);
}
console.log("i18n:check ok");
