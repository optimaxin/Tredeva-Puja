// WCAG AA contrast check for the brand palette. Run: npm run check:contrast
//
// Colours are READ from src/styles/tokens.css, so this script cannot drift from the
// tokens. Each row is a pairing the design system actually uses (see the "Rules" in
// tokens.css and README "Design system"). Normal text needs 4.5:1; large text and UI
// boundaries need 3:1. Translucent surfaces (glass cards) are composited over their
// backdrop before measuring.
import { readFileSync } from "node:fs";

const css = readFileSync(new URL("../src/styles/tokens.css", import.meta.url), "utf8");

/** token name -> "#rrggbb" for every `--color-x: #hex;` and `rgb(r g b / a)` in the theme block. */
const tokens = {};
for (const m of css.matchAll(/--color-([a-z0-9-]+):\s*(#[0-9a-fA-F]{6})\s*;/g))
  tokens[m[1]] = m[2];
for (const m of css.matchAll(
  /--color-([a-z0-9-]+):\s*rgb\((\d+) (\d+) (\d+) \/ ([\d.]+)\)\s*;/g,
))
  tokens[m[1]] = { r: +m[2], g: +m[3], b: +m[4], a: +m[5] };

const toRgb = (c) => {
  if (typeof c === "object") return c;
  const h = c.replace("#", "");
  return {
    r: parseInt(h.slice(0, 2), 16),
    g: parseInt(h.slice(2, 4), 16),
    b: parseInt(h.slice(4, 6), 16),
    a: 1,
  };
};
const get = (name) => {
  const v = tokens[name];
  if (!v) throw new Error(`Unknown token "${name}" (not found in src/styles/tokens.css)`);
  return toRgb(v);
};
/** Composite a (possibly translucent) fg over an opaque bg. */
const over = (fg, bg) => ({
  r: fg.r * fg.a + bg.r * (1 - fg.a),
  g: fg.g * fg.a + bg.g * (1 - fg.a),
  b: fg.b * fg.a + bg.b * (1 - fg.a),
  a: 1,
});
const lum = ({ r, g, b }) => {
  const [R, G, B] = [r, g, b].map((v) => {
    const x = v / 255;
    return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * R + 0.7152 * G + 0.0722 * B;
};
const ratio = (a, b) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

// A surface is a token name, or ["glass", base] = dark-surface-elevated composited on base.
const surface = (s) =>
  Array.isArray(s) ? over(get("dark-surface-elevated"), get(s[1])) : get(s);
const surfaceName = (s) => (Array.isArray(s) ? `glass on ${s[1]}` : s);

const LIGHT = ["ivory", "cream", "warm-white"];
const DARK = ["indigo-deep", "indigo", "dark-surface"];

/** [label, foreground token, background surface, minimum ratio] */
const pairs = [];
const add = (label, fg, bg, min = 4.5) =>
  pairs.push([`${label}: ${fg} on ${surfaceName(bg)}`, fg, bg, min]);

// ---- Light surfaces: body, headings, muted, links, eyebrows, prices, errors ----
for (const bg of LIGHT) {
  add("light  body text", "text-primary", bg);
  add("light  secondary text", "text-secondary", bg);
  add("light  muted text / placeholder", "text-muted", bg);
  add("light  indigo text / outline button", "indigo", bg);
  add("light  gold-ink (prices, links, icons)", "gold-ink", bg);
  add("light  saffron-ink (eyebrows)", "saffron-ink", bg);
  add("light  success text", "success-ink", bg);
  add("light  warning text", "warning-ink", bg);
  add("light  error text", "error-ink", bg);
  add("light  info text", "info-ink", bg);
  add("light  focus ring / input focus border (UI 3:1)", "gold-ink", bg, 3);
}
// ---- Dark surfaces ----
for (const bg of DARK) {
  add("dark   heading / body text", "text-on-dark", bg);
  add("dark   muted text", "text-on-dark-muted", bg);
  add("dark   gold (CTA outline, icons, links)", "gold", bg);
  add("dark   saffron eyebrow", "saffron", bg);
  add("dark   focus ring (UI 3:1)", "gold", bg, 3);
}
// ---- Glass (frosted) cards over the dark base ----
for (const base of ["indigo-deep", "indigo"]) {
  add("glass  text", "text-on-dark", ["glass", base]);
  add("glass  muted text", "text-on-dark-muted", ["glass", base]);
  add("glass  gold", "gold", ["glass", base]);
}
// ---- Hero gradient: text is placed on the deep half. indigo-light is the far endpoint. ----
add("hero   headline at the light end of the gradient", "text-on-dark", "indigo-light");
add("hero   gold at the light end of the gradient", "gold", "indigo-light");
// ---- Buttons / badges (text on a solid fill) ----
add("button primary (gold pill)", "indigo-deep", "gold");
add("button primary-light (indigo pill)", "warm-white", "indigo");
add("button primary-light hover", "warm-white", "indigo-light");
add("badge  saffron", "indigo-deep", "saffron");
add("pill   selected on dark", "indigo-deep", "gold");
add("pill   selected on light", "warm-white", "indigo");
add("skip link", "indigo-deep", "gold");
add("language pill active", "indigo-deep", "gold");

// ---- Motion layer (product-owner override of design.md §7): white stars and the shimmer ----
// Stars are decorative dots, never text. They use warm white (#fffef8), never pure #fff, and
// are kept off the headline by the hero "calm zone" (an indigo-deep scrim, 60% on desktop,
// 50% on phones), so a star pixel behind text reaches at most 0.95 * (1 - scrim) of its
// strength. Each row measures the WORST case: heading text sitting exactly on such a star
// pixel (large text, 3:1). Body-size text over a star pixel is a known, accepted compromise
// (stars are 2-4px dots, like film grain); see README "Motion".
const STARLIGHT = { r: 0xff, g: 0xfe, b: 0xf8, a: 1 };
const SHIMMER_HI = { r: 0xff, g: 0xf4, b: 0xcf, a: 1 };
const motionRows = [];
const addMotion = (label, fg, bg, min) => motionRows.push([label, fg, bg, min]);
const deep = get("indigo-deep");
addMotion("stars  decorative star on indigo-deep (visible, 3:1)", STARLIGHT, deep, 3);
addMotion("stars  gold-tinted star on indigo-deep (3:1)", get("gold"), deep, 3);
addMotion("shimmer highlight (heading text) on indigo-deep", SHIMMER_HI, deep, 4.5);
for (const [where, scrim] of [
  ["desktop calm zone (60%)", 0.6],
  ["phone calm zone (50%)", 0.5],
]) {
  const starPixel = over({ ...STARLIGHT, a: 0.95 * (1 - scrim) }, deep);
  addMotion(
    `stars  heading text over a star pixel, ${where}`,
    get("text-on-dark"),
    starPixel,
    3,
  );
}
for (const [label, fg, bg, min] of motionRows) {
  pairs.push([`${label}`, { direct: fg }, { direct: bg }, min]);
}

// ---- Rules: pairings that MUST fail, proving why we use the -ink tokens ----
const mustFail = [
  ["gold text on ivory", "gold", "ivory"],
  ["saffron text on ivory", "saffron", "ivory"],
  ["on-dark-muted on indigo-light", "text-on-dark-muted", "indigo-light"],
];

let failed = 0;
for (const [label, fg, bg, min] of pairs) {
  const r =
    typeof fg === "object" && fg.direct
      ? ratio(fg.direct, bg.direct)
      : ratio(get(fg), surface(bg));
  const ok = r >= min;
  if (!ok) failed++;
  console.log(
    `${ok ? "PASS" : "FAIL"}  ${r.toFixed(2).padStart(5)}  (min ${min})  ${label}`,
  );
}
console.log(
  "\nRules (these pairings are intentionally NOT used for text; they must stay below AA):",
);
for (const [label, fg, bg] of mustFail) {
  const r = ratio(get(fg), get(bg));
  const ok = r < 4.5;
  if (!ok) failed++;
  console.log(`${ok ? "RULE " : "FAIL "}  ${r.toFixed(2).padStart(5)}  ${label}`);
}
console.log(
  failed ? `\n${failed} check(s) failed` : `\nAll ${pairs.length} pairings pass WCAG AA`,
);
process.exit(failed ? 1 : 0);
