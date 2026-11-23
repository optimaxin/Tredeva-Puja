import type { Request } from 'express';
import type { Role } from '../../db/schema/enums.js';

export type { Role };

/** The authenticated application user, attached to `req.user` by AuthGuard. */
export interface AuthUser {
  id: string;
  firebaseUid: string;
  /** Always freshly read from the database, never from the token's claims. */
  roles: Role[];
  /** Freshly read from `users.phone_verified_at`: true once an OTP-verified phone is on file. */
  phoneVerified: boolean;
}

/** What a Firebase ID token proves, independent of whether we have a `users` row yet. */
export interface VerifiedToken {
  uid: string;
  email?: string;
  phoneNumber?: string;
  /**
   * True only when `phoneNumber` is OTP-backed: the token has a non-empty `phone_number` AND
   * `firebase.identities.phone` lists it. Never infer verification from `phoneNumber` alone.
   */
  phoneVerified: boolean;
  name?: string;
  picture?: string;
  /** The `roles` custom claim currently in the token (a UI hint only). */
  roleClaims: string[];
}

export interface AuthenticatedRequest extends Request {
  /** Set for every authenticated request. */
  firebaseToken?: VerifiedToken;
  /** Set when the token's uid has a `users` row (i.e. after POST /auth/session). */
  user?: AuthUser;
}
