/** Maps API error codes to message keys of the pandit app (strings.ts). Unknown codes fall back to a generic line. */

const KEYS: Record<string, string> = {
  NETWORK_ERROR: "errNetwork",
  OFFER_EXPIRED: "errOfferExpired",
  OFFER_TAKEN: "errOfferTaken",
  PANDIT_UNAVAILABLE: "errPanditUnavailable",
  OTP_INVALID: "otpInvalid",
  OTP_LOCKED: "otpLocked",
  KIT_INVALID: "kitInvalid",
  KIT_ALREADY_TAKEN: "kitTaken",
  KIT_MISMATCH: "kitMismatch",
  BOOKING_NOT_SCANNABLE: "kitNotScannable",
  BOOKING_HAS_KIT: "kitHasKit",
  PASSWORD_CHANGE_REQUIRED: "errPasswordChange",
  RATE_LIMITED: "errRateLimited",
  TOO_MANY_REQUESTS: "errRateLimited",
};

export function errorKey(code: string | undefined, status?: number): string {
  if (code && KEYS[code]) return KEYS[code];
  if (status === 429) return "errRateLimited";
  if (status === 0) return "errNetwork";
  return "errGeneric";
}
