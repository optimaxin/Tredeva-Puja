import { describe, expect, it } from "vitest";
import type { AdminPuja } from "@/lib/api/admin-catalog";
import {
  checkImage,
  cleanList,
  emptyFestivalForm,
  emptyPujaForm,
  emptyTaxonForm,
  formToAliases,
  formToModes,
  formToPujaFields,
  formToTaxonFields,
  hasPujaErrors,
  moveItem,
  paiseToRupees,
  pujaToForm,
  rupeesToPaise,
  validateFestivalForm,
  validatePujaForm,
  validateSlug,
  validateTaxonForm,
  MAX_IMAGE_BYTES,
} from "./catalog-form";

const puja = (over: Partial<AdminPuja> = {}): AdminPuja => ({
  id: "p1",
  slug: "ganesh-puja",
  status: "draft",
  categoryId: "c1",
  deityId: null,
  nameEn: "Ganesh Puja",
  nameHi: "गणेश पूजा",
  shortDescriptionEn: null,
  shortDescriptionHi: null,
  descriptionEn: null,
  descriptionHi: null,
  benefitsEn: ["Calm"],
  benefitsHi: [],
  faqs: [],
  imageKey: null,
  imageUrl: null,
  samagriKitId: null,
  attributes: {},
  position: 0,
  modes: [],
  aliases: [],
  publishedAt: null,
  createdAt: "2026-11-24T00:00:00Z",
  updatedAt: "2026-11-24T00:00:00Z",
  ...over,
});

describe("slug", () => {
  it("accepts lowercase words joined by single hyphens", () => {
    expect(validateSlug("ganesh-puja")).toBeNull();
    expect(validateSlug("a1")).toBeNull();
  });
  it("rejects empty, uppercase, spaces, double or edge hyphens", () => {
    expect(validateSlug("  ")).toBe("required");
    for (const bad of ["Ganesh", "a b", "a--b", "-a", "a-", "ga_nesh", "x".repeat(81)])
      expect(validateSlug(bad), bad).toBe("invalid");
  });
});

describe("rupees and paise", () => {
  it("converts whole and fractional rupees", () => {
    expect(rupeesToPaise("1499")).toBe(149900);
    expect(rupeesToPaise("1,499.50")).toBe(149950);
    expect(rupeesToPaise("0.1")).toBe(10);
    expect(rupeesToPaise("0")).toBe(0);
  });
  it("empty means not priced", () => {
    expect(rupeesToPaise("  ")).toBeNull();
  });
  it("rejects junk, negatives, 3 decimals and anything over the cap", () => {
    for (const bad of ["abc", "-5", "1.234", "1e3", "100001"])
      expect(rupeesToPaise(bad), bad).toBe("invalid");
    expect(rupeesToPaise("100000")).toBe(10_000_000);
  });
  it("round-trips", () => {
    for (const paise of [0, 10, 149900, 149950]) {
      expect(rupeesToPaise(paiseToRupees(paise))).toBe(paise);
    }
    expect(paiseToRupees(null)).toBe("");
    expect(paiseToRupees(149950)).toBe("1499.5");
  });
});

describe("cleanList", () => {
  it("trims, collapses spaces, drops empties and case-insensitive duplicates", () => {
    expect(cleanList([" Satya  Narayan ", "satya narayan", "", "सत्यनारायण"])).toEqual([
      "Satya Narayan",
      "सत्यनारायण",
    ]);
  });
});

describe("puja form", () => {
  it("starts empty with both modes off", () => {
    const f = emptyPujaForm();
    expect(f.modes.offline.enabled).toBe(false);
    expect(validatePujaForm(f)).toMatchObject({ slug: "required", nameEn: "required" });
  });

  it("maps a saved puja into the form and back", () => {
    const form = pujaToForm(
      puja({
        modes: [{ mode: "online", durationMinutes: 45, basePricePaise: 99900 }],
        aliases: ["ganesha puja"],
      }),
    );
    expect(form.modes.online).toEqual({ enabled: true, duration: "45", price: "999" });
    expect(form.modes.offline.enabled).toBe(false);
    expect(formToModes(form)).toEqual([
      { mode: "online", durationMinutes: 45, basePricePaise: 99900 },
    ]);
    expect(formToAliases(form)).toEqual(["ganesha puja"]);
    expect(formToPujaFields(form)).toMatchObject({
      slug: "ganesh-puja",
      categoryId: "c1",
      deityId: null,
      shortDescriptionEn: null,
      benefitsEn: ["Calm"],
    });
  });

  it("an enabled mode must have a duration: there is no default", () => {
    const form = emptyPujaForm();
    form.slug = "a";
    form.nameEn = "A";
    form.nameHi = "अ";
    form.modes.offline.enabled = true;
    expect(form.modes.offline.duration).toBe("");
    expect(validatePujaForm(form).modes.offline).toBe("duration");
  });

  it("an enabled mode with a duration but no price is valid and unpriced", () => {
    const form = emptyPujaForm();
    form.slug = "a";
    form.nameEn = "A";
    form.nameHi = "अ";
    form.modes.offline.enabled = true;
    form.modes.offline.duration = "120";
    expect(hasPujaErrors(validatePujaForm(form))).toBe(false);
    expect(formToModes(form)).toEqual([
      { mode: "offline", durationMinutes: 120, basePricePaise: null },
    ]);
  });

  it("flags a bad duration or price only on enabled modes", () => {
    const form = emptyPujaForm();
    form.slug = "a";
    form.nameEn = "A";
    form.nameHi = "अ";
    form.modes.offline = { enabled: true, duration: "10", price: "" };
    form.modes.online = { enabled: true, duration: "60", price: "12.345" };
    expect(validatePujaForm(form).modes).toEqual({
      offline: "duration",
      online: "price",
    });
    form.modes.offline.enabled = false;
    expect(validatePujaForm(form).modes).toEqual({ online: "price" });
  });

  it("a half-filled FAQ is an error, an empty one is dropped", () => {
    const form = emptyPujaForm();
    form.slug = "a";
    form.nameEn = "A";
    form.nameHi = "अ";
    form.faqs = [
      { qEn: "Q", qHi: "", aEn: "A", aHi: "" },
      { qEn: "", qHi: "", aEn: "", aHi: "" },
      { qEn: "Q", qHi: "प्र", aEn: "A", aHi: "उ" },
    ];
    expect(validatePujaForm(form).faqs).toEqual([0]);
    expect(formToPujaFields(form).faqs).toEqual([
      { qEn: "Q", qHi: "प्र", aEn: "A", aHi: "उ" },
    ]);
  });
});

describe("taxon and festival forms", () => {
  it("validates a taxon", () => {
    expect(validateTaxonForm(emptyTaxonForm())).toEqual({
      slug: "required",
      nameEn: "required",
      nameHi: "required",
    });
    const f = { ...emptyTaxonForm(3), slug: "shiva", nameEn: "Shiva", nameHi: "शिव" };
    expect(validateTaxonForm(f)).toEqual({});
    expect(formToTaxonFields(f)).toMatchObject({ position: 3, descriptionEn: null });
    expect(validateTaxonForm({ ...f, position: "-1" }).position).toBe("invalid");
  });

  it("a festival must end on or after it starts", () => {
    const f = {
      ...emptyFestivalForm(),
      slug: "diwali",
      nameEn: "Diwali",
      nameHi: "दीवाली",
      startsOn: "2026-11-08",
      endsOn: "2026-11-07",
    };
    expect(validateFestivalForm(f)).toEqual({ endsOn: "beforeStart" });
    expect(validateFestivalForm({ ...f, endsOn: "2026-11-08" })).toEqual({});
    expect(validateFestivalForm({ ...f, startsOn: "" }).startsOn).toBe("required");
  });
});

describe("image check and moveItem", () => {
  it("allows JPEG, PNG, WebP up to 2 MB", () => {
    expect(checkImage({ type: "image/webp", size: MAX_IMAGE_BYTES })).toBeNull();
    expect(checkImage({ type: "image/gif", size: 10 })).toBe("type");
    expect(checkImage({ type: "image/png", size: MAX_IMAGE_BYTES + 1 })).toBe("size");
  });
  it("moves within bounds only", () => {
    expect(moveItem(["a", "b", "c"], 1, -1)).toEqual(["b", "a", "c"]);
    expect(moveItem(["a", "b", "c"], 2, 1)).toEqual(["a", "b", "c"]);
    expect(moveItem(["a"], 0, -1)).toEqual(["a"]);
  });
});
