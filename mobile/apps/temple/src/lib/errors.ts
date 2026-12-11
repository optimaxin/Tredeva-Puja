/** Maps thrown values to message-catalogue keys (web messages `identityErrors.*` and `auth.errors.*`). Pure. */
export type AuthErrorKey =
  | "invalidCredentials"
  | "tooManyRequests"
  | "network"
  | "invalidEmail"
  | "weakPassword"
  | "requiresRecentLogin"
  | "unavailable"
  | "generic";

/** Firebase Auth error codes -> `auth.errors.<key>` (subset of the web's mapAuthError that email + password can raise). */
const FIREBASE: Record<string, AuthErrorKey> = {
  "auth/invalid-credential": "invalidCredentials",
  "auth/invalid-login-credentials": "invalidCredentials",
  "auth/wrong-password": "invalidCredentials",
  "auth/user-not-found": "invalidCredentials",
  "auth/missing-password": "invalidCredentials",
  "auth/too-many-requests": "tooManyRequests",
  "auth/quota-exceeded": "tooManyRequests",
  "auth/network-request-failed": "network",
  "auth/invalid-email": "invalidEmail",
  "auth/weak-password": "weakPassword",
  "auth/requires-recent-login": "requiresRecentLogin",
  "auth/user-token-expired": "requiresRecentLogin",
  "auth/user-disabled": "unavailable",
  "auth/operation-not-allowed": "unavailable",
};

export function mapAuthError(error: unknown): AuthErrorKey {
  const code = error && typeof error === "object" && "code" in error ? String((error as { code: unknown }).code) : "";
  return FIREBASE[code] ?? "generic";
}

/** `identityErrors.<code>` for an API error (the envelope code), `UNKNOWN` for anything else. */
export function apiErrorKey(error: unknown): string {
  const code = error && typeof error === "object" && "code" in error ? (error as { code: unknown }).code : undefined;
  const status = error && typeof error === "object" && "status" in error ? (error as { status: unknown }).status : undefined;
  if (typeof code === "string" && typeof status === "number") return `identityErrors.${code}`;
  return "identityErrors.UNKNOWN";
}

/** A valid-looking email (the web sign-in form's check). */
export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
