import type { FamilyRelation, Locale, Role } from '../../../db/schema/enums.js';

/** Row shapes as stored: PII fields are still AES-GCM envelopes here. */
export interface UserRecord {
  id: string;
  firebaseUid: string;
  displayName: string | null;
  emailEnc: string | null;
  emailHash: string | null;
  phoneEnc: string | null;
  phoneHash: string | null;
  photoUrl: string | null;
  locale: Locale;
  phoneVerifiedAt: Date | null;
  /** An admin issued a temporary password that has not been changed yet. */
  mustChangePassword: boolean;
  /** Firebase tokensValidAfterTime when that password was issued (null = unknown). */
  passwordBaselineAt: Date | null;
  createdAt: Date;
}

export interface AddressRecord {
  id: string;
  userId: string;
  label: string;
  line1Enc: string;
  line2Enc: string | null;
  landmarkEnc: string | null;
  city: string;
  state: string;
  pincode: string;
  latitude: number | null;
  longitude: number | null;
  isDefault: boolean;
  createdAt: Date;
}

export type NewAddress = Omit<AddressRecord, 'id' | 'userId' | 'createdAt'>;
export type AddressPatch = Partial<NewAddress>;

export interface FamilyMemberRecord {
  id: string;
  userId: string;
  name: string;
  relation: FamilyRelation;
  gotra: string | null;
  dateOfBirth: string | null;
  nakshatra: string | null;
  createdAt: Date;
}

export type NewFamilyMember = Omit<FamilyMemberRecord, 'id' | 'userId' | 'createdAt'>;
export type FamilyMemberPatch = Partial<NewFamilyMember>;

export interface AuditEntry {
  actorUserId: string | null;
  action: string;
  targetType: string;
  targetId: string | null;
  before: unknown;
  after: unknown;
  requestId: string | null;
  ip: string | null;
}

export type { Role };
