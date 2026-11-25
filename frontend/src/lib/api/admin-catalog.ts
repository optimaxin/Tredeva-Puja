/**
 * Admin puja catalog API (Phase 4, `catalog.manage`). Mirrors docs/PHASE4_CONTRACT.md: pujas,
 * categories, deities and festivals, plus raw-body image uploads to R2 through the API.
 * Errors: 409 SLUG_TAKEN, 409 PUBLISH_REQUIREMENTS_UNMET (`details.missing[]`), 409 IN_USE.
 */
import { createSender, enc, query, type ApiOptions } from "./send";

export type PujaMode = "offline" | "online";
export type PujaStatus = "draft" | "published" | "archived";

export interface ModeInfo {
  mode: PujaMode;
  durationMinutes: number;
  /** null = not priced yet. */
  basePricePaise: number | null;
}

export interface Faq {
  qEn: string;
  qHi: string;
  aEn: string;
  aHi: string;
}

export interface AdminPuja {
  id: string;
  slug: string;
  status: PujaStatus;
  categoryId: string | null;
  deityId: string | null;
  nameEn: string;
  nameHi: string;
  shortDescriptionEn: string | null;
  shortDescriptionHi: string | null;
  descriptionEn: string | null;
  descriptionHi: string | null;
  benefitsEn: string[];
  benefitsHi: string[];
  faqs: Faq[];
  imageKey: string | null;
  imageUrl: string | null;
  samagriKitId: string | null;
  attributes: Record<string, unknown>;
  position: number;
  modes: ModeInfo[];
  aliases: string[];
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AdminPujaListItem {
  id: string;
  slug: string;
  status: PujaStatus;
  nameEn: string;
  nameHi: string;
  categoryId: string | null;
  deityId: string | null;
  priced: boolean;
  updatedAt: string;
}

/** Create / patch body: the editable fields (modes, aliases and the image have their own calls). */
export interface PujaFields {
  slug: string;
  nameEn: string;
  nameHi: string;
  categoryId: string | null;
  deityId: string | null;
  shortDescriptionEn: string | null;
  shortDescriptionHi: string | null;
  descriptionEn: string | null;
  descriptionHi: string | null;
  benefitsEn: string[];
  benefitsHi: string[];
  faqs: Faq[];
  samagriKitId?: string | null;
  attributes?: Record<string, unknown>;
  position?: number;
}

/** Categories and deities share one shape. */
export interface AdminTaxon {
  id: string;
  slug: string;
  nameEn: string;
  nameHi: string;
  descriptionEn: string | null;
  descriptionHi: string | null;
  imageKey: string | null;
  imageUrl: string | null;
  position: number;
  active: boolean;
}

export interface TaxonFields {
  slug: string;
  nameEn: string;
  nameHi: string;
  descriptionEn: string | null;
  descriptionHi: string | null;
  position: number;
}

export interface AdminFestival {
  id: string;
  slug: string;
  nameEn: string;
  nameHi: string;
  descriptionEn: string | null;
  descriptionHi: string | null;
  /** YYYY-MM-DD */
  startsOn: string;
  endsOn: string;
  imageKey: string | null;
  imageUrl: string | null;
  published: boolean;
  /** Linked pujas, in display order. */
  pujaIds: string[];
}

export interface FestivalFields {
  slug: string;
  nameEn: string;
  nameHi: string;
  descriptionEn: string | null;
  descriptionHi: string | null;
  startsOn: string;
  endsOn: string;
  published: boolean;
  pujaIds: string[];
}

export interface PujaPage {
  items: AdminPujaListItem[];
  nextCursor: string | null;
}

export interface ImageResult {
  imageKey: string;
  imageUrl: string | null;
}

export type TaxonKind = "categories" | "deities";

export function createAdminCatalogApi(options: ApiOptions = {}) {
  const send = createSender(options);
  const base = "/admin/catalog";

  const taxa = (kind: TaxonKind) => ({
    list: async () =>
      (await send<{ items: AdminTaxon[] }>("GET", `${base}/${kind}`)).items,
    create: (input: TaxonFields) =>
      send<AdminTaxon>("POST", `${base}/${kind}`, { json: input }),
    update: (id: string, input: Partial<TaxonFields>) =>
      send<AdminTaxon>("PATCH", `${base}/${kind}/${enc(id)}`, { json: input }),
    /** Soft delete. 409 IN_USE while pujas still reference it. */
    remove: (id: string) => send<void>("DELETE", `${base}/${kind}/${enc(id)}`),
    uploadImage: (id: string, file: Blob) =>
      send<ImageResult>("PUT", `${base}/${kind}/${enc(id)}/image`, {
        raw: file,
        contentType: file.type,
      }),
  });

  return {
    pujas: {
      list: (
        params: {
          status?: PujaStatus;
          q?: string;
          cursor?: string | null;
          limit?: number;
        } = {},
      ) =>
        send<PujaPage>(
          "GET",
          `${base}/pujas${query({
            status: params.status,
            q: params.q?.trim(),
            cursor: params.cursor,
            limit: params.limit,
          })}`,
        ),
      get: (id: string) => send<AdminPuja>("GET", `${base}/pujas/${enc(id)}`),
      /** 409 SLUG_TAKEN. */
      create: (input: PujaFields) =>
        send<AdminPuja>("POST", `${base}/pujas`, { json: input }),
      /** 409 SLUG_TAKEN. A new slug of a published puja keeps the old link working. */
      update: (id: string, input: Partial<PujaFields>) =>
        send<AdminPuja>("PATCH", `${base}/pujas/${enc(id)}`, { json: input }),
      /** 409 PUBLISH_REQUIREMENTS_UNMET with `details.missing[]`. */
      publish: (id: string) =>
        send<AdminPuja>("POST", `${base}/pujas/${enc(id)}/publish`),
      unpublish: (id: string) =>
        send<AdminPuja>("POST", `${base}/pujas/${enc(id)}/unpublish`),
      archive: (id: string) =>
        send<AdminPuja>("POST", `${base}/pujas/${enc(id)}/archive`),
      /** Replaces the whole list (at most one row per mode). */
      setModes: async (id: string, modes: ModeInfo[]) =>
        (
          await send<{ modes: ModeInfo[] }>("PUT", `${base}/pujas/${enc(id)}/modes`, {
            json: { modes },
          })
        ).modes,
      /** Replaces the whole list. */
      setAliases: async (id: string, aliases: string[]) =>
        (
          await send<{ aliases: string[] }>("PUT", `${base}/pujas/${enc(id)}/aliases`, {
            json: { aliases },
          })
        ).aliases,
      uploadImage: (id: string, file: Blob) =>
        send<ImageResult>("PUT", `${base}/pujas/${enc(id)}/image`, {
          raw: file,
          contentType: file.type,
        }),
    },
    categories: taxa("categories"),
    deities: taxa("deities"),
    festivals: {
      list: async () =>
        (await send<{ items: AdminFestival[] }>("GET", `${base}/festivals`)).items,
      create: (input: FestivalFields) =>
        send<AdminFestival>("POST", `${base}/festivals`, { json: input }),
      update: (id: string, input: Partial<FestivalFields>) =>
        send<AdminFestival>("PATCH", `${base}/festivals/${enc(id)}`, { json: input }),
      remove: (id: string) => send<void>("DELETE", `${base}/festivals/${enc(id)}`),
      uploadImage: (id: string, file: Blob) =>
        send<ImageResult>("PUT", `${base}/festivals/${enc(id)}/image`, {
          raw: file,
          contentType: file.type,
        }),
    },
  };
}

export type AdminCatalogApi = ReturnType<typeof createAdminCatalogApi>;

export const adminCatalogApi: AdminCatalogApi = createAdminCatalogApi();
