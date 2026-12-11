export type { components, paths } from "./schema";

export type Role = "customer" | "pandit" | "admin" | "super_admin" | "staff" | "temple" | "temple_admin";
export type ApiLocale = "en" | "hi" | "te" | "ta" | "bn" | "mr" | "gu";

/** The signed-in user, as returned by POST /auth/session and GET /me (mirrors frontend identity.ts `Me`). */
export interface Me {
  id: string;
  firebaseUid: string;
  displayName: string | null;
  email: string | null;
  /** E.164, decrypted for the owner only. */
  phone: string | null;
  photoUrl: string | null;
  locale: ApiLocale;
  roles: Role[];
  permissions: string[];
  phoneVerified: boolean;
  mustChangePassword: boolean;
  phoneVerifiedAt: string | null;
  createdAt: string;
}
