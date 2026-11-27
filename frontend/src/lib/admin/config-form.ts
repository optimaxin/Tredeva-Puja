/**
 * Helpers for the pricing / refund-policy editors. The backend owns the shape of `data`
 * (docs/PHASE5_CONTRACT.md: every business number is configuration), so the editor is generic:
 * it walks whatever JSON it is given, shows `*Bps` values as percentages and `*Paise` values as
 * rupees, and writes the same structure back. Nothing here knows a specific field.
 */

export type ConfigPath = readonly (string | number)[];
export type ConfigKind = "bps" | "paise" | "number" | "boolean" | "string";

export function getAt(root: unknown, path: ConfigPath): unknown {
  return path.reduce<unknown>(
    (node, key) =>
      node && typeof node === "object"
        ? (node as Record<string | number, unknown>)[key]
        : undefined,
    root,
  );
}

/** Immutable set: returns a copy of `root` with `value` at `path`. */
export function setAt<T>(root: T, path: ConfigPath, value: unknown): T {
  if (path.length === 0) return value as T;
  const [head, ...rest] = path as [string | number, ...(string | number)[]];
  const copy: unknown = Array.isArray(root)
    ? [...(root as unknown[])]
    : { ...(root as Record<string, unknown>) };
  (copy as Record<string | number, unknown>)[head] = setAt(
    (root as Record<string | number, unknown> | undefined)?.[head],
    rest,
    value,
  );
  return copy as T;
}

/** Immutable removal of an array element. */
export function removeAt<T>(root: T, path: ConfigPath, index: number): T {
  const list = getAt(root, path);
  if (!Array.isArray(list)) return root;
  return setAt(
    root,
    path,
    list.filter((_, i) => i !== index),
  );
}

/** Lists whose members are fixed by the backend (one row per pandit tier): no add, no remove. */
const FIXED_LISTS: ReadonlySet<string> = new Set(["tiers"]);
export const isFixedList = (key: string | number | undefined): boolean =>
  FIXED_LISTS.has(String(key));

/** Fields that identify a row and are not editable (the tier name: `standard` must stay). */
export const isLockedField = (path: ConfigPath): boolean =>
  path.length >= 3 && path[0] === "tiers" && path[path.length - 1] === "tier";

type Row = Record<string, unknown>;

/** The first IST hour (0-23) not covered by any existing window, or null when the day is full. */
function freeHour(windows: Row[]): number | null {
  const taken = new Set<number>();
  for (const w of windows) {
    const start = Number(w.startHour);
    const end = Number(w.endHour) % 24;
    for (let h = 0; h < 24; h++) {
      if (start < end ? h >= start && h < end : h >= start || h < end) taken.add(h);
    }
  }
  for (let h = 0; h < 24; h++) if (!taken.has(h)) return h;
  return null;
}

/**
 * A starting row for `list` that the backend schema can accept: urgency rules must be strictly
 * increasing and time-of-day windows must have a unique code and not overlap. Any other list
 * copies its last row. Returns undefined when no row can be added (the day is full).
 */
export function blankRow(key: string | number | undefined, list: unknown[]): unknown {
  const rows = list as Row[];
  const last = rows[rows.length - 1];
  if (key === "urgencyRules") {
    const max = rows.reduce((m, r) => Math.max(m, Number(r.maxLeadMinutes) || 0), 0);
    return { maxLeadMinutes: max > 0 ? max * 2 : 360, premiumBps: 0 };
  }
  if (key === "timeOfDayWindows") {
    const hour = freeHour(rows);
    if (hour === null) return undefined;
    const codes = new Set(rows.map((r) => r.code));
    let n = rows.length + 1;
    while (codes.has(`window_${n}`)) n++;
    return { code: `window_${n}`, startHour: hour, endHour: hour + 1, premiumBps: 0 };
  }
  return last;
}

/** Appends a row (see blankRow) so a new row starts from a shape the backend accepts. */
export function appendRow<T>(root: T, path: ConfigPath, blank?: unknown): T {
  const list = getAt(root, path);
  if (!Array.isArray(list)) return root;
  const template = blank ?? blankRow(path[path.length - 1], list);
  if (template === undefined) return root;
  return setAt(root, path, [...list, structuredClone(template)]);
}

export function kindOf(key: string | number, value: unknown): ConfigKind | null {
  if (typeof value === "boolean") return "boolean";
  if (typeof value === "string") return "string";
  if (typeof value === "number") {
    const name = String(key);
    if (/bps$/i.test(name)) return "bps";
    if (/paise$/i.test(name)) return "paise";
    return "number";
  }
  return null;
}

/** "afterAssignmentBps" -> "After assignment"; "gst_rate" -> "Gst rate". Units are shown by the input. */
export function humanize(key: string): string {
  const base = key
    .replace(/(Bps|Paise)$/i, "")
    .replace(/[_-]+/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .trim()
    .toLowerCase();
  return base ? base[0]!.toUpperCase() + base.slice(1) : key;
}

const NUMBER = /^\d+(\.\d+)?$/;

/** 1850 -> "18.5", 10000 -> "100". */
export const bpsToPercentText = (bps: number): string => String(bps / 100);
/** "18.5" -> 1850; null when the text is not a non-negative number. */
export function percentTextToBps(text: string): number | null {
  const t = text.trim();
  return NUMBER.test(t) ? Math.round(parseFloat(t) * 100) : null;
}

/** 249900 -> "2499", 249950 -> "2499.5". */
export const paiseToRupeesText = (paise: number): string => String(paise / 100);
export function rupeesTextToPaise(text: string): number | null {
  const t = text.trim();
  return NUMBER.test(t) ? Math.round(parseFloat(t) * 100) : null;
}

/** A plain number field: "30" -> 30. The backend's plain numbers (minutes, hours) are whole numbers. */
export function numberText(text: string): number | null {
  const t = text.trim();
  return /^\d+$/.test(t) ? Number(t) : null;
}

/** The `{ path, message }` issues of a 400 VALIDATION_ERROR on a config save, as "path: message". */
export function configIssues(details: unknown): string[] {
  if (!Array.isArray(details)) return [];
  return details.flatMap((d): string[] => {
    if (!d || typeof d !== "object") return [];
    const { path, message } = d as { path?: unknown; message?: unknown };
    if (typeof message !== "string") return [];
    return [typeof path === "string" && path ? `${path}: ${message}` : message];
  });
}

/** Multipliers are stored as bps of 1.0 (12500 = x1.25); the backend allows x1.00 to x3.00. */
export const MIN_MULTIPLIER_BPS = 10000;
export const MAX_MULTIPLIER_BPS = 30000;
export const bpsToFactorText = (bps: number): string => String(bps / 10000);
export function factorTextToBps(text: string): number | null {
  const t = text.trim();
  if (!NUMBER.test(t)) return null;
  const bps = Math.round(parseFloat(t) * 10000);
  return bps >= MIN_MULTIPLIER_BPS && bps <= MAX_MULTIPLIER_BPS ? bps : null;
}

/** True when two documents differ (for the Save button). Key order is ignored. */
export function sameConfig(a: unknown, b: unknown): boolean {
  return JSON.stringify(sortKeys(a)) === JSON.stringify(sortKeys(b));
}

function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === "object")
    return Object.fromEntries(
      Object.entries(v as Record<string, unknown>)
        .sort(([x], [y]) => (x < y ? -1 : 1))
        .map(([k, val]) => [k, sortKeys(val)]),
    );
  return v;
}
