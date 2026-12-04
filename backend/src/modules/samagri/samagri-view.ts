import type { KitItem } from '../../db/schema/samagri.js';
import { buildKitPayload } from './kit-signing.js';
import type {
  KitRecord,
  PickupPointRecord,
  StockRecord,
  UnitRecord,
} from './repositories/samagri.repository.js';

export interface KitView {
  id: string;
  sku: string;
  name: string;
  nameEn: string;
  nameHi: string;
  items: KitItem[];
  pricePaise: number | null;
  status: KitRecord['status'];
  createdAt: string;
  updatedAt: string;
}
export const toKitView = (k: KitRecord): KitView => ({
  id: k.id,
  sku: k.sku,
  name: k.nameEn,
  nameEn: k.nameEn,
  nameHi: k.nameHi,
  items: k.items,
  pricePaise: k.pricePaise,
  status: k.status,
  createdAt: k.createdAt.toISOString(),
  updatedAt: k.updatedAt.toISOString(),
});

export const toPointView = (p: PickupPointRecord) => ({
  id: p.id,
  name: p.name,
  city: p.city,
  state: p.state,
  pincode: p.pincode,
  address: p.address,
  active: p.active,
  createdAt: p.createdAt.toISOString(),
  updatedAt: p.updatedAt.toISOString(),
});

export const toStockView = (s: StockRecord) => ({
  kitId: s.kitId,
  pickupPointId: s.pickupPointId,
  onHand: s.onHand,
  updatedAt: s.updatedAt.toISOString(),
});

/** Admin view of a unit. The payload (code + public signature) is what the QR encodes; it holds no secret. */
export const toUnitView = (u: UnitRecord) => ({
  id: u.id,
  code: u.code,
  payload: buildKitPayload(u.code, u.signature),
  kitId: u.kitId,
  pickupPointId: u.pickupPointId,
  status: u.status,
  bookingId: u.bookingId,
  pickedUpByPanditId: u.pickedUpByPanditId,
  pickedUpAt: u.pickedUpAt?.toISOString() ?? null,
  voidedAt: u.voidedAt?.toISOString() ?? null,
  voidReason: u.voidReason,
  createdAt: u.createdAt.toISOString(),
});
