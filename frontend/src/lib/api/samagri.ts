/**
 * Samagri kits (Phase 9e): the public verify page, the pandit's kit scan and the admin console.
 * Shapes follow backend/src/modules/samagri (`samagri-public.controller.ts`,
 * `samagri-admin.controller.ts`, `samagri-view.ts`, `dto/schemas.ts`).
 */
import { IdentityApiError } from "./identity";
import type { Page } from "./reviews";
import { createSender, enc, query, type ApiOptions } from "./send";

export interface KitItem {
  nameEn: string;
  nameHi: string;
  qty: number;
  unit: string;
}
export type KitStatus = "draft" | "active" | "retired";
export const KIT_STATUSES: readonly KitStatus[] = ["draft", "active", "retired"];
export type UnitStatus = "issued" | "picked_up" | "used" | "void";
export const UNIT_STATUSES: readonly UnitStatus[] = [
  "issued",
  "picked_up",
  "used",
  "void",
];

export interface Kit {
  id: string;
  sku: string;
  name: string;
  nameEn: string;
  nameHi: string;
  items: KitItem[];
  pricePaise: number | null;
  status: KitStatus;
  createdAt: string;
  updatedAt: string;
}
export interface KitInput {
  sku: string;
  nameEn: string;
  nameHi: string;
  items: KitItem[];
  pricePaise: number | null;
}
export interface PickupPoint {
  id: string;
  name: string;
  city: string;
  state: string;
  pincode: string;
  address: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}
export type PickupPointInput = Omit<PickupPoint, "id" | "createdAt" | "updatedAt">;
export interface StockRow {
  kitId: string;
  pickupPointId: string;
  onHand: number;
  updatedAt: string;
}
export interface KitUnit {
  id: string;
  code: string;
  /** What the QR encodes (`TK1.<code>.<sig>`): public, holds no secret. */
  payload: string;
  kitId: string;
  pickupPointId: string;
  status: UnitStatus;
  bookingId: string | null;
  pickedUpByPanditId: string | null;
  pickedUpAt: string | null;
  voidedAt: string | null;
  voidReason: string | null;
  createdAt: string;
}
export interface UnitLabel {
  unitId: string;
  code: string;
  payload: string;
  status: UnitStatus;
  kit: { sku: string; nameEn: string; nameHi: string } | null;
  pickupPoint: { name: string; city: string } | null;
  issuedAt: string;
}

export interface KitSummary {
  name: string;
  nameEn: string;
  nameHi: string;
  items: KitItem[];
}
export interface VerifiedKit {
  status: "VALID";
  kit: KitSummary;
  pickupPoint: { city: string };
  issuedAt: string;
}
export type VerifyResult = { valid: true; data: VerifiedKit } | { valid: false };

export interface ScanResult {
  alreadyCollected: boolean;
  unit: { id: string; code: string; status: UnitStatus; pickedUpAt: string | null };
  kit: KitSummary;
}

/** The booking detail's `samagriKit` (`pending` until the pandit scanned a unit). */
export interface BookingSamagriKit extends KitSummary {
  status: "pending" | "collected";
}

/** `TK1.<12-char code>.<base64url signature>`: the QR payload (backend `kit-signing.ts`). */
export function parseKitPayload(
  payload: string,
): { code: string; signature: string } | null {
  const m = /^TK1\.([A-HJ-NP-Z2-9]{12})\.([A-Za-z0-9_-]{86})$/.exec(payload.trim());
  return m ? { code: m[1]!, signature: m[2]! } : null;
}
/** A bare kit code, as printed under the QR. */
export const KIT_CODE_RE = /^[A-HJ-NP-Z2-9]{12}$/;

export function createVerifyApi(options: ApiOptions = {}) {
  const send = createSender(options);
  return {
    /**
     * Public, no auth needed. Anything that is not a genuine live unit is a 404 (`KIT_INVALID`),
     * which is a normal answer here, not an error.
     */
    verify: async (code: string): Promise<VerifyResult> => {
      try {
        return {
          valid: true,
          data: await send<VerifiedKit>("GET", `/verify/${enc(code)}`),
        };
      } catch (e) {
        if (e instanceof IdentityApiError && e.status === 404) return { valid: false };
        throw e;
      }
    },
  };
}
export type VerifyApi = ReturnType<typeof createVerifyApi>;
export const verifyApi: VerifyApi = createVerifyApi();

export function createPanditKitsApi(options: ApiOptions = {}) {
  const send = createSender(options);
  return {
    /** 422 KIT_INVALID; 409 KIT_ALREADY_TAKEN | KIT_MISMATCH | BOOKING_NOT_SCANNABLE | BOOKING_HAS_KIT. */
    scan: (input: { payload: string; bookingId: string }) =>
      send<ScanResult>("POST", "/pandit/kits/scan", { json: input }),
  };
}
export type PanditKitsApi = ReturnType<typeof createPanditKitsApi>;
export const panditKitsApi: PanditKitsApi = createPanditKitsApi();

export function createAdminSamagriApi(options: ApiOptions = {}) {
  const send = createSender(options);
  const base = "/admin/samagri";
  type Cur = { cursor?: string | null };
  return {
    kits: (params: { status?: KitStatus } & Cur = {}) =>
      send<Page<Kit>>("GET", `${base}/kits${query({ ...params })}`),
    createKit: (input: KitInput) => send<Kit>("POST", `${base}/kits`, { json: input }),
    updateKit: (id: string, patch: Partial<KitInput> & { status?: KitStatus }) =>
      send<Kit>("PATCH", `${base}/kits/${enc(id)}`, { json: patch }),
    linkPuja: (pujaTypeId: string, kitId: string | null) =>
      send<{ pujaTypeId: string; kitId: string | null }>(
        "PUT",
        `${base}/puja-types/${enc(pujaTypeId)}/kit`,
        { json: { kitId } },
      ),
    pickupPoints: (params: { active?: boolean } & Cur = {}) =>
      send<Page<PickupPoint>>(
        "GET",
        `${base}/pickup-points${query({
          active: params.active === undefined ? undefined : String(params.active),
          cursor: params.cursor,
        })}`,
      ),
    createPickupPoint: (input: PickupPointInput) =>
      send<PickupPoint>("POST", `${base}/pickup-points`, { json: input }),
    updatePickupPoint: (id: string, patch: Partial<PickupPointInput>) =>
      send<PickupPoint>("PATCH", `${base}/pickup-points/${enc(id)}`, { json: patch }),
    stock: (params: { kitId?: string; pickupPointId?: string } = {}) =>
      send<{ items: StockRow[] }>("GET", `${base}/stock${query({ ...params })}`),
    receive: (input: {
      kitId: string;
      pickupPointId: string;
      quantity: number;
      note?: string;
    }) =>
      send<{ kitId: string; pickupPointId: string; onHand: number }>(
        "POST",
        `${base}/stock/receive`,
        {
          json: input,
        },
      ),
    adjust: (input: {
      kitId: string;
      pickupPointId: string;
      delta: number;
      note: string;
    }) =>
      send<{ kitId: string; pickupPointId: string; onHand: number }>(
        "POST",
        `${base}/stock/adjust`,
        {
          json: input,
        },
      ),
    units: (
      params: { kitId?: string; pickupPointId?: string; status?: UnitStatus } & Cur = {},
    ) => send<Page<KitUnit>>("GET", `${base}/units${query({ ...params })}`),
    /** 503 KIT_SIGNING_NOT_CONFIGURED, 409 INSUFFICIENT_STOCK | KIT_NOT_ACTIVE. */
    issue: (input: { kitId: string; pickupPointId: string; count: number }) =>
      send<{ items: KitUnit[] }>("POST", `${base}/units`, { json: input }),
    label: (id: string) => send<UnitLabel>("GET", `${base}/units/${enc(id)}/label`),
    voidUnit: (id: string, reason: string) =>
      send<KitUnit>("POST", `${base}/units/${enc(id)}/void`, { json: { reason } }),
  };
}
export type AdminSamagriApi = ReturnType<typeof createAdminSamagriApi>;
export const adminSamagriApi: AdminSamagriApi = createAdminSamagriApi();
