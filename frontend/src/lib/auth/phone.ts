/**
 * Phone number normalisation for sign-in. Pure and framework-free.
 * Output is E.164 (what Firebase and the API expect). India (+91) is the default country.
 */
export const DEFAULT_COUNTRY_CODE = "+91";

export type PhoneParseResult =
  { ok: true; e164: string } | { ok: false; reason: "empty" | "invalid" };

const E164 = /^\+[1-9]\d{6,14}$/;
/** Indian mobile numbers: 10 digits starting 6-9. */
const INDIA_MOBILE = /^[6-9]\d{9}$/;

/**
 * Accepts "98765 43210", "09876543210", "+91 98765-43210", "91 9876543210", "0091 9876543210",
 * and other international numbers written with a leading "+" or "00".
 */
export function normalizePhone(
  input: string,
  defaultCountryCode: string = DEFAULT_COUNTRY_CODE,
): PhoneParseResult {
  const trimmed = input.trim();
  if (trimmed === "") return { ok: false, reason: "empty" };
  if (/[^\d\s\-().+]/.test(trimmed)) return { ok: false, reason: "invalid" };

  let digits = trimmed.replace(/\D/g, "");
  const hadPlus = trimmed.startsWith("+");
  // "+" must be a single leading character.
  if (trimmed.slice(1).includes("+")) return { ok: false, reason: "invalid" };

  let international = hadPlus;
  if (!international && digits.startsWith("00")) {
    digits = digits.slice(2);
    international = true;
  }

  if (!international) {
    const cc = defaultCountryCode.replace(/\D/g, "");
    if (cc === "91") {
      // Trunk prefix "0" before a 10-digit number; or "91" already typed without "+".
      if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
      else if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
    }
    digits = `${cc}${digits}`;
  }

  const e164 = `+${digits}`;
  if (!E164.test(e164)) return { ok: false, reason: "invalid" };
  if (e164.startsWith("+91") && !INDIA_MOBILE.test(e164.slice(3))) {
    return { ok: false, reason: "invalid" };
  }
  return { ok: true, e164 };
}

/** "+919876543210" -> "+91 98••• ••210" for confirmation text. Falls back to the input. */
export function maskPhone(e164: string): string {
  const match = /^\+91(\d{2})\d{5}(\d{3})$/.exec(e164);
  if (match) return `+91 ${match[1]}••• ••${match[2]}`;
  if (e164.length > 6)
    return `${e164.slice(0, 3)}${"•".repeat(e164.length - 6)}${e164.slice(-3)}`;
  return e164;
}
