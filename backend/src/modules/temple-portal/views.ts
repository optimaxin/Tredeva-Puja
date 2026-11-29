import type { PortalRole, RequestKind } from '../../db/schema/temple-portal.js';
import type { RequestRow } from './repositories/temple-portal.repository.js';
import type {
  PendingRef,
  PortalBookingRecord,
  PortalChadawaRecord,
  PortalSlotRecord,
  PujaWithCounts,
} from './repositories/temple-portal.repository.js';
import type { OfferingRecord } from '../chadawa/repositories/chadawa.repository.js';

/**
 * What the temple is shown. Deliberately NOT here: user ids, phone / email / address / city of a devotee, payment ids,
 * provider order ids, linked-account ids, the convenience fee Trideva keeps on a chadawa (decisions 4 and 8).
 */
export interface PendingRefView {
  id: string;
  kind: RequestKind;
}

const iso = (d: Date | null): string | null => (d ? d.toISOString() : null);

export const groupPending = (refs: PendingRef[]): Map<string, PendingRefView[]> => {
  const out = new Map<string, PendingRefView[]>();
  for (const r of refs) {
    if (!r.targetId) continue;
    const list = out.get(r.targetId) ?? [];
    list.push({ id: r.id, kind: r.kind });
    out.set(r.targetId, list);
  }
  return out;
};

/** The temple's share of an offering that was refunded is the offering itself; the fee was never the temple's. */
export const toChadawaItem = (r: PortalChadawaRecord) => ({
  id: r.id,
  reference: r.reference,
  createdAt: r.createdAt.toISOString(),
  paidAt: iso(r.capturedAt),
  offeringName: r.offeringName,
  offeringNameHi: r.offeringNameHi,
  offeringPaise: r.offeringPaise,
  devoteeName: r.devoteeName,
  sankalpNames: r.sankalpNames,
  status: r.status,
  transferStatus: r.transferStatus,
  refundedPaise: r.status === 'refunded' ? r.offeringPaise : 0,
  receiptNumber: r.receiptNumber,
});
export type ChadawaItem = ReturnType<typeof toChadawaItem>;

export const toChadawaDetail = (r: PortalChadawaRecord) => ({
  ...toChadawaItem(r),
  reversedPaise: r.transferReversedPaise,
  receipt: { available: r.receiptNumber !== null, number: r.receiptNumber },
});

export const toBookingItem = (r: PortalBookingRecord) => ({
  id: r.id,
  reference: r.reference,
  createdAt: r.createdAt.toISOString(),
  paidAt: iso(r.capturedAt),
  templePujaId: r.templePujaId,
  pujaName: r.pujaName,
  pujaNameHi: r.pujaNameHi,
  slotId: r.slotId,
  slotStartsAt: r.slotStartsAt.toISOString(),
  viewingMode: r.viewingMode,
  devoteeName: r.devoteeName,
  sankalpNames: r.sankalpNames,
  pricePaise: r.pricePaise,
  commissionPaise: r.commissionPaise,
  netPaise: r.netPaise,
  status: r.status,
  transferStatus: r.transferStatus,
});

export const toSlotItem = (s: PortalSlotRecord, pending?: PendingRefView[]) => ({
  id: s.id,
  templePujaId: s.templePujaId,
  pujaName: s.pujaName,
  pujaNameHi: s.pujaNameHi,
  startsAt: s.startsAt.toISOString(),
  endsAt: s.endsAt.toISOString(),
  capacity: s.capacity,
  booked: s.booked,
  status: s.status,
  hasStream: s.streamUrl !== null,
  hasRecording: s.recordingUrl !== null,
  pendingRequests: pending ?? [],
});
export type SlotItem = ReturnType<typeof toSlotItem>;

/** The answer to a slot write: the item plus the temple's own links (never returned by a public route). */
export const toSlotDetail = (s: PortalSlotRecord, pending?: PendingRefView[]) => ({
  ...toSlotItem(s, pending),
  streamUrl: s.streamUrl,
  recordingUrl: s.recordingUrl,
});

export const toPujaItem = (p: PujaWithCounts, pending?: PendingRefView[]) => ({
  id: p.id,
  name: p.name,
  nameHi: p.nameHi,
  description: p.description,
  descriptionHi: p.descriptionHi,
  pricePaise: p.pricePaise,
  viewingModes: p.viewingModes,
  capacity: p.capacity,
  isActive: p.isActive,
  upcomingSlots: p.upcomingSlots,
  pendingRequests: pending ?? [],
});

export const toOfferingItem = (o: OfferingRecord, pending?: PendingRefView[]) => ({
  id: o.id,
  slug: o.slug,
  name: o.name,
  nameHi: o.nameHi,
  description: o.description,
  descriptionHi: o.descriptionHi,
  amountPaise: o.amountPaise,
  minPaise: o.minPaise,
  maxPaise: o.maxPaise,
  isActive: o.isActive,
  pendingRequests: pending ?? [],
});

const TARGET_TYPE_LABEL = {
  offering: 'offering',
  temple_puja: 'temple_puja',
  slot: 'slot',
} as const;

export interface RequestExtras {
  targetLabel: string | null;
}

/** A request as the temple sees it. */
export const toRequestView = (r: RequestRow, x: RequestExtras) => ({
  id: r.id,
  kind: r.kind,
  targetType: r.targetType ? TARGET_TYPE_LABEL[r.targetType] : null,
  targetId: r.targetId,
  targetLabel: x.targetLabel,
  payload: r.payload,
  reason: r.reason,
  status: r.status,
  decisionNote: r.decisionNote,
  decidedAt: iso(r.decidedAt),
  appliedAt: iso(r.appliedAt),
  createdAt: r.createdAt.toISOString(),
  requestedByName: r.requestedByName,
});
export type RequestView = ReturnType<typeof toRequestView>;

/** The same request in the admin inbox: which temple, who decided it. */
export const toAdminRequestView = (r: RequestRow, x: RequestExtras) => ({
  ...toRequestView(r, x),
  templeId: r.templeId,
  templeName: r.templeName,
  requestedBy: r.requestedBy,
  decidedBy: r.decidedBy,
  decidedByName: r.decidedByName,
});

export type { PortalRole };
