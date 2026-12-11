/**
 * Maps Firebase Auth error codes to message keys under `auth.errors.*`.
 * Pure so it is testable without Firebase.
 */
export type AuthErrorKey =
  | "invalidPhone"
  | "invalidCode"
  | "codeExpired"
  | "tooManyRequests"
  | "captcha"
  | "network"
  | "popupClosed"
  | "popupBlocked"
  | "accountExists"
  | "unauthorizedDomain"
  | "providerDisabled"
  | "invalidEmail"
  | "linkInvalid"
  | "unavailable"
  | "numberInUse"
  | "alreadyLinked"
  | "requiresRecentLogin"
  | "notSignedIn"
  | "phoneGeneric"
  | "invalidCredentials"
  | "weakPassword"
  | "generic";

const MAP: Record<string, AuthErrorKey> = {
  "auth/invalid-phone-number": "invalidPhone",
  "auth/missing-phone-number": "invalidPhone",
  "auth/invalid-verification-code": "invalidCode",
  "auth/missing-verification-code": "invalidCode",
  "auth/code-expired": "codeExpired",
  "auth/session-expired": "codeExpired",
  "auth/too-many-requests": "tooManyRequests",
  "auth/quota-exceeded": "tooManyRequests",
  "auth/captcha-check-failed": "captcha",
  "auth/missing-app-credential": "captcha",
  "auth/invalid-app-credential": "captcha",
  "auth/network-request-failed": "network",
  "auth/popup-closed-by-user": "popupClosed",
  "auth/cancelled-popup-request": "popupClosed",
  "auth/user-cancelled": "popupClosed",
  "auth/popup-blocked": "popupBlocked",
  "auth/account-exists-with-different-credential": "accountExists",
  "auth/email-already-in-use": "accountExists",
  "auth/unauthorized-domain": "unauthorizedDomain",
  "auth/operation-not-allowed": "providerDisabled",
  "auth/invalid-email": "invalidEmail",
  "auth/invalid-action-code": "linkInvalid",
  "auth/expired-action-code": "linkInvalid",
  "auth/user-disabled": "unavailable",
  "auth/web-storage-unsupported": "unavailable",
  "auth/internal-error": "generic",
  // Email + password (accounts an admin created, e.g. pandits).
  "auth/invalid-credential": "invalidCredentials",
  "auth/invalid-login-credentials": "invalidCredentials",
  "auth/wrong-password": "invalidCredentials",
  "auth/user-not-found": "invalidCredentials",
  "auth/missing-password": "invalidCredentials",
  "auth/weak-password": "weakPassword",
  // Linking a phone to the signed-in account.
  "auth/credential-already-in-use": "numberInUse",
  "auth/provider-already-linked": "alreadyLinked",
  "auth/requires-recent-login": "requiresRecentLogin",
  "auth/user-token-expired": "requiresRecentLogin",
};

/** Where the error came from: "link" = linking a phone to the signed-in account. */
export type AuthErrorContext = "signIn" | "link";

/**
 * Thrown by startPhoneLink's confirm() when the number is already on another Firebase account
 * (typically one created on another Tredeva platform that shares this Firebase project). Carries
 * an ID token from signing in to that account with the same SMS code, which proves ownership and
 * lets the API merge the signed-in account into it.
 */
export class PhoneOwnedError extends Error {
  constructor(readonly ownerIdToken: string) {
    super("auth-phone-owned-by-another-account");
    this.name = "PhoneOwnedError";
  }
}

/** Message of the Error startPhoneLink throws when nobody is signed in (see sign-in.ts). */
export const NOT_SIGNED_IN = "auth-not-signed-in";

/** True when the user simply dismissed a popup: show nothing rather than an error. */
export function isUserCancellation(error: unknown): boolean {
  return mapAuthError(error) === "popupClosed";
}

export function mapAuthError(
  error: unknown,
  context: AuthErrorContext = "signIn",
): AuthErrorKey {
  if (error instanceof Error && error.message === NOT_SIGNED_IN) return "notSignedIn";
  const code =
    error && typeof error === "object" && "code" in error
      ? String((error as { code: unknown }).code)
      : "";
  // When linking, "exists with different credential" means the number is on another account.
  if (context === "link" && code === "auth/account-exists-with-different-credential") {
    return "numberInUse";
  }
  return MAP[code] ?? (context === "link" ? "phoneGeneric" : "generic");
}
