import type {
  LinkedAccountRecord,
  TempleOnboardingRecord,
  TempleRecord,
} from './repositories/temples.repository.js';
import type { OnboardingStep } from './constants.js';

/** The PUBLIC temple: no bank, no registration document, no linked account, no commission (decision 13). */
export const toPublicTemple = (t: TempleRecord) => ({
  id: t.id,
  slug: t.slug,
  name: t.name,
  nameHi: t.nameHi,
  legalName: t.legalName,
  city: t.city,
  state: t.state,
  deitySlugs: t.deitySlugs,
  description: t.description,
  descriptionHi: t.descriptionHi,
  images: t.images,
  latitude: t.latitude,
  longitude: t.longitude,
});
export type PublicTemple = ReturnType<typeof toPublicTemple>;

const iso = (d: Date | null) => (d ? d.toISOString() : null);

export const toAdminTemple = (t: TempleRecord) => ({
  ...toPublicTemple(t),
  registrationNo: t.registrationNo,
  commissionBps: t.commissionBps,
  status: t.status,
  createdAt: t.createdAt.toISOString(),
  updatedAt: t.updatedAt.toISOString(),
});

export const toLinkedAccountView = (l: LinkedAccountRecord | null) =>
  l
    ? {
        status: l.status,
        statusDetail: l.statusDetail,
        providerAccountId: l.providerAccountId,
        providerProductId: l.providerProductId,
        settlementSubmitted: l.settlementSubmittedAt !== null,
        lastSyncedAt: iso(l.lastSyncedAt),
      }
    : { status: 'not_started' as const };

/** Onboarding as the admin sees it. The bank number is never here: last4, IFSC and the holder name only. */
export function toOnboardingView(
  o: TempleOnboardingRecord | null,
  linked: LinkedAccountRecord | null,
  temple: TempleRecord,
) {
  const steps: Record<OnboardingStep, boolean> = {
    registration_no: Boolean(temple.registrationNo),
    trust_document: Boolean(o?.documentKey),
    bank_verified: Boolean(o?.bankVerifiedAt),
    video_verified: Boolean(o?.videoVerifiedAt),
    linked_account: linked?.status === 'activated',
  };
  return {
    steps,
    missing: (Object.keys(steps) as OnboardingStep[]).filter((s) => !steps[s]),
    document: {
      kind: o?.documentKind ?? null,
      mime: o?.documentMime ?? null,
      uploadedAt: iso(o?.documentUploadedAt ?? null),
      uploadedBy: o?.documentUploadedBy ?? null,
    },
    bank: {
      onFile: Boolean(o?.bankLast4),
      holderName: o?.bankHolderName ?? null,
      ifsc: o?.bankIfsc ?? null,
      last4: o?.bankLast4 ?? null,
      updatedAt: iso(o?.bankUpdatedAt ?? null),
      verifiedAt: iso(o?.bankVerifiedAt ?? null),
      verifiedBy: o?.bankVerifiedBy ?? null,
    },
    video: {
      notes: o?.videoNotes ?? null,
      verifiedAt: iso(o?.videoVerifiedAt ?? null),
      verifiedBy: o?.videoVerifiedBy ?? null,
    },
    activatedAt: iso(o?.activatedAt ?? null),
    activatedBy: o?.activatedBy ?? null,
    linkedAccount: toLinkedAccountView(linked),
  };
}

export type TempleAdminDetail = ReturnType<typeof toAdminTemple> & {
  onboarding: ReturnType<typeof toOnboardingView>;
};
