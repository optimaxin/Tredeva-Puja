import { createHmac } from 'node:crypto';
import { aadhaarHash } from './aadhaar.js';
import { blindIndex } from './blind-index.js';
import { decrypt, encrypt, type KeyRing } from './aes-gcm.js';

export const PII_CRYPTO = Symbol('PII_CRYPTO');

/** Column labels bound into the ciphertext as AAD. Changing one makes old data unreadable. */
export const PII_FIELDS = {
  userEmail: 'users.email',
  userPhone: 'users.phone',
  addressLine1: 'addresses.line1',
  addressLine2: 'addresses.line2',
  addressLandmark: 'addresses.landmark',
  /** JSON snapshot of the address a booking was made for (Phase 5). */
  bookingAddressSnapshot: 'bookings.address_snapshot',
  /** The 4 digit door OTP (Phase 6a): encrypted so the customer can read it back. */
  bookingDoorOtp: 'booking_otps.otp',
  /** Original text of a chat message (Phase 6b); the recipient's masked copy is derived from it. */
  chatMessageBody: 'chat_messages.body',
  panditPan: 'pandit_profiles.pan',
  panditBankAccount: 'pandit_bank_accounts.account_number',
  /** A temple's settlement bank account number (Phase 7a). Sent only to the payment provider, never returned. */
  templeBankAccount: 'temple_onboarding.bank_account_number',
} as const;

export type PiiField = (typeof PII_FIELDS)[keyof typeof PII_FIELDS];

/** Everything the app needs to protect PII, behind one injectable object. */
export class PiiCrypto {
  constructor(
    private readonly ring: KeyRing,
    private readonly pepper: string,
  ) {}

  encrypt(field: PiiField, plaintext: string): string {
    return encrypt(this.ring, plaintext, field);
  }

  decrypt(field: PiiField, envelope: string): string {
    return decrypt(this.ring, envelope, field);
  }

  encryptNullable(field: PiiField, plaintext: string | null | undefined): string | null {
    return plaintext === null || plaintext === undefined ? null : this.encrypt(field, plaintext);
  }

  decryptNullable(field: PiiField, envelope: string | null | undefined): string | null {
    return envelope === null || envelope === undefined ? null : this.decrypt(field, envelope);
  }

  emailHash(email: string): string {
    return blindIndex(this.pepper, 'email', email);
  }

  phoneHash(phone: string): string {
    return blindIndex(this.pepper, 'phone', phone);
  }

  /** Blind index for a PAN (uppercase, trimmed): duplicate detection only, never reversible. */
  panHash(pan: string): string {
    return blindIndex(this.pepper, 'pan', pan);
  }

  aadhaarHash(aadhaarNumber: string): string {
    return aadhaarHash(this.pepper, aadhaarNumber);
  }

  /** HMAC (hex) of a door OTP, bound to its booking so a hash cannot be replayed on another booking. */
  otpHash(bookingId: string, otp: string): string {
    return createHmac('sha256', this.pepper).update(`door-otp:${bookingId}:${otp}`).digest('hex');
  }
}
