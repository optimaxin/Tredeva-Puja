import { vi } from "vitest";
import type {
  AdminFestival,
  AdminPuja,
  AdminPujaListItem,
  AdminTaxon,
} from "@/lib/api/admin-catalog";

/** Shared fixtures for the catalog admin tests. */
export const puja = (over: Partial<AdminPuja> = {}): AdminPuja => ({
  id: "p1",
  slug: "ganesh-puja",
  status: "draft",
  categoryId: "c1",
  deityId: "d1",
  nameEn: "Ganesh Puja",
  nameHi: "गणेश पूजा",
  shortDescriptionEn: "Begin well.",
  shortDescriptionHi: "शुभ आरंभ।",
  descriptionEn: null,
  descriptionHi: null,
  benefitsEn: [],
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

export const listItem = (over: Partial<AdminPujaListItem> = {}): AdminPujaListItem => ({
  id: "p1",
  slug: "ganesh-puja",
  status: "draft",
  nameEn: "Ganesh Puja",
  nameHi: "गणेश पूजा",
  categoryId: "c1",
  deityId: "d1",
  priced: false,
  updatedAt: "2026-11-24T00:00:00Z",
  ...over,
});

export const taxon = (over: Partial<AdminTaxon> = {}): AdminTaxon => ({
  id: "c1",
  slug: "life-events",
  nameEn: "Life events",
  nameHi: "जीवन के संस्कार",
  descriptionEn: null,
  descriptionHi: null,
  imageKey: null,
  imageUrl: null,
  position: 1,
  active: true,
  ...over,
});

export const festival = (over: Partial<AdminFestival> = {}): AdminFestival => ({
  id: "f1",
  slug: "diwali",
  nameEn: "Diwali",
  nameHi: "दीवाली",
  descriptionEn: null,
  descriptionHi: null,
  startsOn: "2026-11-08",
  endsOn: "2026-11-12",
  imageKey: null,
  imageUrl: null,
  published: false,
  pujaIds: [],
  ...over,
});

export const makeApi = () => ({
  pujas: {
    list: vi.fn(),
    get: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    publish: vi.fn(),
    unpublish: vi.fn(),
    archive: vi.fn(),
    setModes: vi.fn(),
    setAliases: vi.fn(),
    uploadImage: vi.fn(),
  },
  categories: {
    list: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
    uploadImage: vi.fn(),
  },
  deities: {
    list: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
    uploadImage: vi.fn(),
  },
  festivals: {
    list: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
    uploadImage: vi.fn(),
  },
});
