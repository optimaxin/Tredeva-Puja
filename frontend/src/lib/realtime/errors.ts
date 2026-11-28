import { API_ERROR_CODES, IdentityApiError, type ApiErrorCode } from "@/lib/api/identity";
import { RealtimeError } from "./client";

const KNOWN: ReadonlySet<string> = new Set(API_ERROR_CODES);

/** True when a socket send failed because the socket was not usable (not because the server said no). */
export const isTransportFailure = (error: unknown): boolean =>
  error instanceof RealtimeError &&
  (error.code === "NOT_CONNECTED" || error.code === "TIMEOUT");

/**
 * Socket acks carry `{ error: { code } }`. Turns one into the same IdentityApiError the HTTP
 * client throws, so one message table (`identityErrors.*`) covers both paths.
 */
export function toApiError(error: unknown): unknown {
  if (!(error instanceof RealtimeError)) return error;
  const code: IdentityApiError["code"] =
    error.code === "RATE_LIMITED"
      ? "RATE_LIMITED"
      : KNOWN.has(error.code)
        ? (error.code as ApiErrorCode)
        : "UNKNOWN";
  return new IdentityApiError({
    status: 0,
    code,
    message: error.message,
    details: error.details,
  });
}
