/**
 * Request payload builders for the decisions that need admin approval (contract decision 7).
 * Each builder takes what the form holds (strings) and returns the strict `payload` the API
 * expects, or the first problem key (a message key the form translates). The payload field
 * names mirror the existing admin endpoints (ASSUMED, see types.ts `RequestPayloads`); the API
 * validates again and an approval re-validates against the then-current state.
 */
import { parseRupeesToPaise } from "./money";
import {
  VIEWING_MODES,
  type CreateRequestInput,
  type PortalRole,
  type RequestKind,
  type RequestPayloads,
  type ViewingMode,
} from "./types";

/** Lowercase URL slug: Latin letters and digits joined by "-", at most 80 chars (a Hindi-only name slugifies to ""). */
export function slugify(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

export const REASON_MIN = 3;
export const REASON_MAX = 1000;
export const MAX_PENDING_REQUESTS = 20;
export const NAME_MAX = 120;
export const DESCRIPTION_MAX = 1000;
export const MAX_CAPACITY = 100_000;

export type Built<K extends RequestKind, P = string> =
  { ok: true; payload: RequestPayloads[K] } | { ok: false; problem: P };

export function reasonProblem(reason: string): "reasonShort" | "reasonLong" | null {
  const length = reason.trim().length;
  if (length < REASON_MIN) return "reasonShort";
  if (length > REASON_MAX) return "reasonLong";
  return null;
}

const orNull = (value: string): string | null => value.trim() || null;

// --- offering_create / offering_change_amount -----------------------------------------

export interface AmountDraft {
  mode: "fixed" | "custom";
  /** Rupees. */
  amount: string;
  min: string;
  max: string;
}

export type AmountProblem = "amount" | "range";

type AmountFields = { amountPaise: number | null; minPaise?: number; maxPaise?: number };

export function amountFields(
  d: AmountDraft,
): { ok: true; fields: AmountFields } | { ok: false; problem: AmountProblem } {
  if (d.mode === "fixed") {
    const amountPaise = parseRupeesToPaise(d.amount);
    if (amountPaise === null) return { ok: false, problem: "amount" };
    return { ok: true, fields: { amountPaise } };
  }
  const min = parseRupeesToPaise(d.min);
  const max = parseRupeesToPaise(d.max);
  if (min === null || max === null || min > max) return { ok: false, problem: "range" };
  return { ok: true, fields: { amountPaise: null, minPaise: min, maxPaise: max } };
}

export interface OfferingCreateDraft extends AmountDraft {
  name: string;
  nameHi: string;
  description: string;
  descriptionHi: string;
}

export type OfferingCreateProblem = "name" | "slug" | AmountProblem;

export function buildOfferingCreate(
  d: OfferingCreateDraft,
): Built<"offering_create", OfferingCreateProblem> {
  const name = d.name.trim();
  if (name.length < 2 || name.length > NAME_MAX) return { ok: false, problem: "name" };
  const slug = slugify(name);
  // A Hindi-only name slugifies to "": the temple must give a Latin name too (the slug is URL-safe).
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) return { ok: false, problem: "slug" };
  const amount = amountFields(d);
  if (!amount.ok) return amount;
  return {
    ok: true,
    payload: {
      slug,
      name,
      nameHi: orNull(d.nameHi),
      description: orNull(d.description),
      descriptionHi: orNull(d.descriptionHi),
      ...amount.fields,
    },
  };
}

export function buildOfferingChangeAmount(
  d: AmountDraft,
): Built<"offering_change_amount", AmountProblem> {
  const amount = amountFields(d);
  if (!amount.ok) return amount;
  return { ok: true, payload: amount.fields };
}

// --- puja_create / puja_change_price ---------------------------------------------------

export interface PujaCreateDraft {
  pujaTypeId: string;
  price: string;
  capacity: string;
  modes: ViewingMode[];
  description: string;
  descriptionHi: string;
}

export type PujaCreateProblem = "puja" | "price" | "capacity" | "modes";

export function parseCapacity(text: string): number | null {
  if (!/^\d{1,6}$/.test(text.trim())) return null;
  const n = Number(text.trim());
  return n >= 1 && n <= MAX_CAPACITY ? n : null;
}

export function buildPujaCreate(
  d: PujaCreateDraft,
): Built<"puja_create", PujaCreateProblem> {
  if (!d.pujaTypeId) return { ok: false, problem: "puja" };
  const pricePaise = parseRupeesToPaise(d.price);
  if (pricePaise === null) return { ok: false, problem: "price" };
  const capacity = parseCapacity(d.capacity);
  if (capacity === null) return { ok: false, problem: "capacity" };
  const modes = VIEWING_MODES.filter((m) => d.modes.includes(m));
  if (modes.length === 0) return { ok: false, problem: "modes" };
  return {
    ok: true,
    payload: {
      pujaTypeId: d.pujaTypeId,
      pricePaise,
      viewingModes: [...modes],
      capacity,
      description: orNull(d.description),
      descriptionHi: orNull(d.descriptionHi),
    },
  };
}

export function buildPujaChangePrice(price: string): Built<"puja_change_price", "price"> {
  const pricePaise = parseRupeesToPaise(price);
  if (pricePaise === null) return { ok: false, problem: "price" };
  return { ok: true, payload: { pricePaise } };
}

// --- slot_cancel / profile_change ------------------------------------------------------

export function buildSlotCancel(): Built<"slot_cancel", never> {
  return { ok: true, payload: {} };
}

export function buildProfileChange(d: {
  description: string;
  descriptionHi: string;
}): Built<"profile_change", "empty" | "long"> {
  const description = d.description.trim();
  const descriptionHi = d.descriptionHi.trim();
  if (!description && !descriptionHi) return { ok: false, problem: "empty" };
  if (description.length > DESCRIPTION_MAX || descriptionHi.length > DESCRIPTION_MAX)
    return { ok: false, problem: "long" };
  return {
    ok: true,
    payload: {
      ...(description ? { description } : {}),
      ...(descriptionHi ? { descriptionHi } : {}),
    },
  };
}

// --- the POST body ----------------------------------------------------------------------

/** `targetId` is only for kinds that point at an existing offering, puja or slot. */
export const KIND_TARGET: Record<
  RequestKind,
  "offering" | "temple_puja" | "slot" | null
> = {
  offering_create: null,
  offering_change_amount: "offering",
  puja_create: null,
  puja_change_price: "temple_puja",
  slot_cancel: "slot",
  profile_change: null,
};

export function toCreateInput(
  kind: RequestKind,
  payload: object,
  reason: string,
  targetId?: string,
): CreateRequestInput {
  return {
    kind,
    ...(KIND_TARGET[kind] && targetId ? { targetId } : {}),
    payload: payload as Record<string, unknown>,
    reason: reason.trim(),
  };
}

/**
 * Who may withdraw a pending request: an owner any of the temple's, a manager their own (the API
 * enforces it). The temple's request view carries the filer's display NAME, not an id, so a
 * manager is matched by name; when the name is unknown the button is offered and the API decides.
 */
export function canWithdraw(
  role: PortalRole,
  myName: string | null | undefined,
  filedBy: string | null | undefined,
): boolean {
  if (role === "owner") return true;
  if (role !== "manager") return false;
  if (!filedBy || !myName) return true;
  return filedBy.trim() === myName.trim();
}
