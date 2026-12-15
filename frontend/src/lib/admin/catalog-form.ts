/**
 * Form models and validation for the admin catalog (docs/PHASE4_CONTRACT.md). Pure functions:
 * the components keep strings in state, this module turns them into API bodies and back.
 * Validation returns error CODES (translated by the component under `admin.catalog.errors`).
 */
import type {
  AdminFestival,
  AdminPuja,
  AdminTaxon,
  Faq,
  FestivalFields,
  ModeInfo,
  PujaFields,
  PujaMode,
  TaxonFields,
} from "@/lib/api/admin-catalog";

export const PUJA_MODES: readonly PujaMode[] = ["offline", "online"];

export const SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const MAX_SLUG = 80;
export const MAX_ALIASES = 30;
export const MAX_ALIAS_LENGTH = 80;
export const MIN_DURATION = 15;
export const MAX_DURATION = 1440;
export const MAX_PRICE_PAISE = 10_000_000;

export const IMAGE_TYPES: readonly string[] = ["image/jpeg", "image/png", "image/webp"];
export const MAX_IMAGE_BYTES = 2 * 1024 * 1024;

/** Client-side pre-check; the API still checks size and magic bytes. */
export function checkImage(file: { type: string; size: number }): "type" | "size" | null {
  if (!IMAGE_TYPES.includes(file.type)) return "type";
  if (file.size > MAX_IMAGE_BYTES) return "size";
  return null;
}

export type SlugError = "required" | "invalid";

export function validateSlug(slug: string): SlugError | null {
  const value = slug.trim();
  if (!value) return "required";
  if (value.length > MAX_SLUG || !SLUG_PATTERN.test(value)) return "invalid";
  return null;
}

/** "1,499.50" or "1499" -> paise. "" -> null (not priced). Anything else -> "invalid". */
export function rupeesToPaise(text: string): number | null | "invalid" {
  const value = text.trim().replace(/,/g, "");
  if (value === "") return null;
  if (!/^\d+(\.\d{1,2})?$/.test(value)) return "invalid";
  const paise = Math.round(Number(value) * 100);
  return paise > MAX_PRICE_PAISE ? "invalid" : paise;
}

/** Paise -> "1499" or "1499.5" (no grouping, so it round-trips through rupeesToPaise). */
export function paiseToRupees(paise: number | null): string {
  if (paise === null) return "";
  const rupees = paise / 100;
  return Number.isInteger(rupees) ? String(rupees) : rupees.toFixed(2).replace(/0$/, "");
}

/** Trimmed, de-duplicated (case-insensitively), empty rows dropped. Order kept. */
export function cleanList(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of values) {
    const value = raw.trim().replace(/\s+/g, " ");
    const key = value.toLowerCase();
    if (value && !seen.has(key)) {
      seen.add(key);
      out.push(value);
    }
  }
  return out;
}

const orNull = (text: string): string | null => text.trim() || null;

// ---------------------------------------------------------------------------------------
// Puja
// ---------------------------------------------------------------------------------------

export interface ModeForm {
  enabled: boolean;
  duration: string;
  /** In rupees; empty = not priced. */
  price: string;
}

export interface PujaForm {
  slug: string;
  nameEn: string;
  nameHi: string;
  categoryId: string;
  deityId: string;
  shortDescriptionEn: string;
  shortDescriptionHi: string;
  descriptionEn: string;
  descriptionHi: string;
  benefitsEn: string[];
  benefitsHi: string[];
  faqs: Faq[];
  modes: Record<PujaMode, ModeForm>;
  aliases: string[];
}

const emptyMode = (): ModeForm => ({
  enabled: false,
  duration: "",
  price: "",
});

/** Quick picks for the duration field, in minutes. Any value from 15 to 1440 can still be typed. */
export const DURATION_PRESETS = [30, 60, 90, 120, 180, 240] as const;

export function emptyPujaForm(): PujaForm {
  return {
    slug: "",
    nameEn: "",
    nameHi: "",
    categoryId: "",
    deityId: "",
    shortDescriptionEn: "",
    shortDescriptionHi: "",
    descriptionEn: "",
    descriptionHi: "",
    benefitsEn: [],
    benefitsHi: [],
    faqs: [],
    // No default duration: the admin must choose how long the puja is (it sets the length of every booking slot).
    modes: { offline: emptyMode(), online: emptyMode() },
    aliases: [],
  };
}

export function pujaToForm(p: AdminPuja): PujaForm {
  const form = emptyPujaForm();
  for (const m of p.modes) {
    form.modes[m.mode] = {
      enabled: true,
      duration: String(m.durationMinutes),
      price: paiseToRupees(m.basePricePaise),
    };
  }
  return {
    ...form,
    slug: p.slug,
    nameEn: p.nameEn,
    nameHi: p.nameHi,
    categoryId: p.categoryId ?? "",
    deityId: p.deityId ?? "",
    shortDescriptionEn: p.shortDescriptionEn ?? "",
    shortDescriptionHi: p.shortDescriptionHi ?? "",
    descriptionEn: p.descriptionEn ?? "",
    descriptionHi: p.descriptionHi ?? "",
    benefitsEn: [...p.benefitsEn],
    benefitsHi: [...p.benefitsHi],
    faqs: p.faqs.map((f) => ({ ...f })),
    aliases: [...p.aliases],
  };
}

export type ModeError = "duration" | "price";
export interface PujaFormErrors {
  slug?: SlugError;
  nameEn?: "required";
  nameHi?: "required";
  modes: Partial<Record<PujaMode, ModeError>>;
  /** Indexes of FAQ rows that are only half filled. */
  faqs: number[];
}

export function validatePujaForm(form: PujaForm): PujaFormErrors {
  const errors: PujaFormErrors = { modes: {}, faqs: [] };
  const slug = validateSlug(form.slug);
  if (slug) errors.slug = slug;
  if (!form.nameEn.trim()) errors.nameEn = "required";
  if (!form.nameHi.trim()) errors.nameHi = "required";
  for (const mode of PUJA_MODES) {
    const m = form.modes[mode];
    if (!m.enabled) continue;
    const minutes = Number(m.duration);
    if (
      !/^\d+$/.test(m.duration.trim()) ||
      minutes < MIN_DURATION ||
      minutes > MAX_DURATION
    ) {
      errors.modes[mode] = "duration";
    } else if (rupeesToPaise(m.price) === "invalid") {
      errors.modes[mode] = "price";
    }
  }
  form.faqs.forEach((f, i) => {
    const parts = [f.qEn, f.qHi, f.aEn, f.aHi].map((x) => x.trim());
    // A question/answer row needs all four texts, or nothing (then it is dropped).
    if (parts.some(Boolean) && !parts.every(Boolean)) errors.faqs.push(i);
  });
  return errors;
}

export function hasPujaErrors(e: PujaFormErrors): boolean {
  return (
    Boolean(e.slug || e.nameEn || e.nameHi) ||
    Object.keys(e.modes).length > 0 ||
    e.faqs.length > 0
  );
}

export function formToPujaFields(form: PujaForm): PujaFields {
  return {
    slug: form.slug.trim(),
    nameEn: form.nameEn.trim(),
    nameHi: form.nameHi.trim(),
    categoryId: form.categoryId || null,
    deityId: form.deityId || null,
    shortDescriptionEn: orNull(form.shortDescriptionEn),
    shortDescriptionHi: orNull(form.shortDescriptionHi),
    descriptionEn: orNull(form.descriptionEn),
    descriptionHi: orNull(form.descriptionHi),
    benefitsEn: cleanList(form.benefitsEn),
    benefitsHi: cleanList(form.benefitsHi),
    faqs: form.faqs
      .map((f) => ({
        qEn: f.qEn.trim(),
        qHi: f.qHi.trim(),
        aEn: f.aEn.trim(),
        aHi: f.aHi.trim(),
      }))
      .filter((f) => f.qEn && f.qHi && f.aEn && f.aHi),
  };
}

/** Call only on a validated form. */
export function formToModes(form: PujaForm): ModeInfo[] {
  return PUJA_MODES.filter((mode) => form.modes[mode].enabled).map((mode) => {
    const m = form.modes[mode];
    const price = rupeesToPaise(m.price);
    return {
      mode,
      durationMinutes: Number(m.duration),
      basePricePaise: price === "invalid" ? null : price,
    };
  });
}

export const formToAliases = (form: PujaForm): string[] =>
  cleanList(form.aliases).slice(0, MAX_ALIASES);

// ---------------------------------------------------------------------------------------
// Category / deity
// ---------------------------------------------------------------------------------------

export interface TaxonForm {
  slug: string;
  nameEn: string;
  nameHi: string;
  descriptionEn: string;
  descriptionHi: string;
  position: string;
}

export const emptyTaxonForm = (position = 0): TaxonForm => ({
  slug: "",
  nameEn: "",
  nameHi: "",
  descriptionEn: "",
  descriptionHi: "",
  position: String(position),
});

export const taxonToForm = (t: AdminTaxon): TaxonForm => ({
  slug: t.slug,
  nameEn: t.nameEn,
  nameHi: t.nameHi,
  descriptionEn: t.descriptionEn ?? "",
  descriptionHi: t.descriptionHi ?? "",
  position: String(t.position),
});

export interface TaxonFormErrors {
  slug?: SlugError;
  nameEn?: "required";
  nameHi?: "required";
  position?: "invalid";
}

const isNonNegativeInt = (text: string) => /^\d{1,6}$/.test(text.trim());

export function validateTaxonForm(form: TaxonForm): TaxonFormErrors {
  const errors: TaxonFormErrors = {};
  const slug = validateSlug(form.slug);
  if (slug) errors.slug = slug;
  if (!form.nameEn.trim()) errors.nameEn = "required";
  if (!form.nameHi.trim()) errors.nameHi = "required";
  if (!isNonNegativeInt(form.position)) errors.position = "invalid";
  return errors;
}

export const hasErrors = (e: object): boolean => Object.keys(e).length > 0;

export const formToTaxonFields = (form: TaxonForm): TaxonFields => ({
  slug: form.slug.trim(),
  nameEn: form.nameEn.trim(),
  nameHi: form.nameHi.trim(),
  descriptionEn: orNull(form.descriptionEn),
  descriptionHi: orNull(form.descriptionHi),
  position: Number(form.position),
});

// ---------------------------------------------------------------------------------------
// Festival
// ---------------------------------------------------------------------------------------

export interface FestivalForm {
  slug: string;
  nameEn: string;
  nameHi: string;
  descriptionEn: string;
  descriptionHi: string;
  startsOn: string;
  endsOn: string;
  published: boolean;
  pujaIds: string[];
}

export const emptyFestivalForm = (): FestivalForm => ({
  slug: "",
  nameEn: "",
  nameHi: "",
  descriptionEn: "",
  descriptionHi: "",
  startsOn: "",
  endsOn: "",
  published: false,
  pujaIds: [],
});

export const festivalToForm = (f: AdminFestival): FestivalForm => ({
  slug: f.slug,
  nameEn: f.nameEn,
  nameHi: f.nameHi,
  descriptionEn: f.descriptionEn ?? "",
  descriptionHi: f.descriptionHi ?? "",
  startsOn: f.startsOn,
  endsOn: f.endsOn,
  published: f.published,
  pujaIds: [...f.pujaIds],
});

export interface FestivalFormErrors {
  slug?: SlugError;
  nameEn?: "required";
  nameHi?: "required";
  startsOn?: "required";
  endsOn?: "required" | "beforeStart";
}

const isDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v);

export function validateFestivalForm(form: FestivalForm): FestivalFormErrors {
  const errors: FestivalFormErrors = {};
  const slug = validateSlug(form.slug);
  if (slug) errors.slug = slug;
  if (!form.nameEn.trim()) errors.nameEn = "required";
  if (!form.nameHi.trim()) errors.nameHi = "required";
  if (!isDate(form.startsOn)) errors.startsOn = "required";
  if (!isDate(form.endsOn)) errors.endsOn = "required";
  else if (isDate(form.startsOn) && form.endsOn < form.startsOn)
    errors.endsOn = "beforeStart";
  return errors;
}

export const formToFestivalFields = (form: FestivalForm): FestivalFields => ({
  slug: form.slug.trim(),
  nameEn: form.nameEn.trim(),
  nameHi: form.nameHi.trim(),
  descriptionEn: orNull(form.descriptionEn),
  descriptionHi: orNull(form.descriptionHi),
  startsOn: form.startsOn,
  endsOn: form.endsOn,
  published: form.published,
  pujaIds: form.pujaIds,
});

/** Moves one item of an ordered id list; out-of-range moves return the list unchanged. */
export function moveItem<T>(list: readonly T[], index: number, delta: -1 | 1): T[] {
  const target = index + delta;
  if (index < 0 || index >= list.length || target < 0 || target >= list.length)
    return [...list];
  const next = [...list];
  [next[index], next[target]] = [next[target]!, next[index]!];
  return next;
}
