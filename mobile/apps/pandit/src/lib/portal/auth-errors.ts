/** Maps Firebase Auth error codes to message keys under the web catalogue `auth.errors.*` (port of frontend/src/lib/firebase/auth-errors.ts, email/password subset). */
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

export function mapAuthError(error: unknown): AuthErrorKey {
  const code = error && typeof error === "object" && "code" in error ? String((error as { code: unknown }).code) : "";
  return MAP[code] ?? "generic";
}
