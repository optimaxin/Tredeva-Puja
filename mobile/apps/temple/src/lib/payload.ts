/**
 * Turns a change request's `payload` into labelled rows a person can read (the admin inbox and
 * the temple's own request list), instead of raw JSON. Unknown keys still show, as plain text,
 * so a backend field this client does not know about is never hidden from the approver.
 */
export type PayloadValue =
  | { type: "text"; text: string }
  | { type: "money"; paise: number }
  | { type: "number"; value: number }
  | { type: "modes"; modes: string[] }
  | { type: "custom" };

export interface PayloadRow {
  /** The payload field name; the UI translates `templePortal.payload.<key>` when it exists. */
  key: string;
  value: PayloadValue;
}

const MONEY = new Set(["amountPaise", "minPaise", "maxPaise", "pricePaise"]);
const NUMBER = new Set(["capacity"]);
// Rows are shown in this order first, then any other key.
const ORDER = [
  "name",
  "nameHi",
  "slug",
  "pujaTypeId",
  "amountPaise",
  "minPaise",
  "maxPaise",
  "pricePaise",
  "capacity",
  "viewingModes",
  "description",
  "descriptionHi",
];

export function payloadRows(
  payload: Record<string, unknown> | null | undefined,
): PayloadRow[] {
  if (!payload || typeof payload !== "object") return [];
  const keys = Object.keys(payload).sort((a, b) => {
    const ia = ORDER.indexOf(a);
    const ib = ORDER.indexOf(b);
    return (ia === -1 ? ORDER.length : ia) - (ib === -1 ? ORDER.length : ib);
  });
  const rows: PayloadRow[] = [];
  for (const key of keys) {
    const raw = payload[key];
    if (MONEY.has(key)) {
      if (raw === null && key === "amountPaise")
        rows.push({ key, value: { type: "custom" } });
      else if (typeof raw === "number")
        rows.push({ key, value: { type: "money", paise: raw } });
      continue;
    }
    if (NUMBER.has(key) && typeof raw === "number") {
      rows.push({ key, value: { type: "number", value: raw } });
      continue;
    }
    if (key === "viewingModes" && Array.isArray(raw)) {
      rows.push({
        key,
        value: {
          type: "modes",
          modes: raw.filter((m): m is string => typeof m === "string"),
        },
      });
      continue;
    }
    if (typeof raw === "string") {
      if (raw.trim() !== "") rows.push({ key, value: { type: "text", text: raw } });
    } else if (typeof raw === "number" || typeof raw === "boolean") {
      rows.push({ key, value: { type: "text", text: String(raw) } });
    }
    // null, objects and arrays that are not known fields are left out rather than guessed at.
  }
  return rows;
}
