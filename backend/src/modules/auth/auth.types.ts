import type { Request } from 'express';
import type { Role } from '../../db/schema/enums.js';
import type { Permission } from '../../db/schema/permissions.js';

export type { Role, Permission };

/** The authenticated application user, attached to `req.user` by AuthGuard. */
export interface AuthUser {
  id: string;
  firebaseUid: string;
  /** Always freshly read from the database, never from the token's claims. */
  roles: Role[];
  /**
   * EFFECTIVE feature permissions, freshly read from the database: every permission for admin /
   * super_admin, the ticked set for staff, empty for everyone else. Never taken from token claims.
   */
  permissions: Permission[];
  /** Freshly read from `users.phone_verified_at`: true once an OTP-verified phone is on file. */
  phoneVerified: boolean;
  /** Freshly read from `users.must_change_password`: an admin-issued temporary password is still in use. */
  mustChangePassword: boolean;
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
  /**
   * Firebase `firebase.sign_in_provider` of this token: 'google.com', 'phone', 'password', 'custom',
   * 'anonymous', ... Used so email+password can log an existing user in but never create one.
   */
  signInProvider?: string;
  /** Unix seconds of the user's last real sign-in (`auth_time`), used to demand a fresh login. */
  authTime?: number;
}

export interface AuthenticatedRequest extends Request {
  /** Set for every authenticated request. */
  firebaseToken?: VerifiedToken;
  /** Set when the token's uid has a `users` row (i.e. after POST /auth/session). */
  user?: AuthUser;
}
