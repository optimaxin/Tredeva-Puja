import { vi } from "vitest";
import type { ReactElement } from "react";
import {
  TemplePortalContext,
  type TemplePortalValue,
} from "@/components/temple-portal/portal-context";
import type { TemplePortalApi } from "@/lib/api/temple-portal";
import { capabilitiesFor } from "@/lib/temple-portal/roles";
import type { PortalRole, TempleMe, TempleStatus } from "@/lib/temple-portal/types";
import { renderWithIntl } from "./intl";

export const range30 = { from: "2026-11-01", to: "2026-11-30" };

export function makeMe(
  role: PortalRole = "manager",
  status: TempleStatus = "active",
): TempleMe {
  return {
    user: { id: "u1", displayName: "Asha", portalRole: role },
    temple: {
      id: "t1",
      slug: "kashi-temple",
      name: "Kashi Temple",
      nameHi: "काशी मंदिर",
      city: "Varanasi",
      state: "Uttar Pradesh",
      status,
      bookable: true,
      commissionBps: 1000,
    },
    linkedAccountStatus: "activated",
  };
}

/** A fake portal API: every method is a vi.fn() returning an empty-ish answer unless overridden. */
export function makeApi(over: Record<string, unknown> = {}) {
  const api = {
    me: vi.fn().mockResolvedValue(makeMe()),
    stats: {
      overview: vi.fn(),
      timeseries: vi.fn().mockResolvedValue({ points: [] }),
      offerings: vi.fn().mockResolvedValue({ items: [] }),
      pujas: vi.fn().mockResolvedValue({ items: [] }),
    },
    chadawa: {
      list: vi.fn().mockResolvedValue({ items: [], nextCursor: null }),
      get: vi.fn(),
      receipt: vi.fn().mockResolvedValue(new Blob(["pdf"])),
    },
    bookings: { list: vi.fn().mockResolvedValue({ items: [], nextCursor: null }) },
    pujas: {
      list: vi.fn().mockResolvedValue({ items: [] }),
      update: vi.fn(),
      createSlot: vi.fn(),
    },
    slots: {
      list: vi.fn().mockResolvedValue({ items: [] }),
      update: vi.fn(),
      roster: vi.fn(),
    },
    offerings: { list: vi.fn().mockResolvedValue({ items: [] }), update: vi.fn() },
    settlements: { get: vi.fn() },
    exportCsv: vi.fn().mockResolvedValue(new Blob(["a,b"])),
    requests: {
      create: vi.fn(),
      list: vi.fn().mockResolvedValue({ items: [], nextCursor: null }),
      get: vi.fn(),
      withdraw: vi.fn(),
    },
    ...over,
  };
  return api;
}

export type FakeApi = ReturnType<typeof makeApi>;

export function renderPortal(
  ui: ReactElement,
  {
    api = makeApi(),
    role = "manager",
    status = "active",
    locale = "en",
  }: {
    api?: FakeApi;
    role?: PortalRole;
    status?: TempleStatus;
    locale?: "en" | "hi";
  } = {},
) {
  const me = makeMe(role, status);
  const value: TemplePortalValue = {
    me,
    caps: capabilitiesFor(role, status),
    api: api as unknown as TemplePortalApi,
    templeName: locale === "hi" ? "काशी मंदिर" : "Kashi Temple",
    reloadMe: async () => {},
  };
  return {
    api,
    ...renderWithIntl(
      <TemplePortalContext.Provider value={value}>{ui}</TemplePortalContext.Provider>,
      { locale },
    ),
  };
}
