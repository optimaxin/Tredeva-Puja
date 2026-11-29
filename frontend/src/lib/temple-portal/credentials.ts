import type { ShareTextInput } from "@/lib/hiring/credentials";

/** The login page of the temple portal on this site, for a locale. */
export function buildTempleLoginUrl(origin: string, locale: string): string {
  return `${origin.replace(/\/+$/, "")}/${locale}/temple-portal/sign-in`;
}

/**
 * The message an admin hands to a temple user, with the one-time password. `name` is the
 * person; the temple name is passed through `templeName`. Pure so it can be tested.
 */
export function buildTempleShareText(
  input: ShareTextInput & { templeName?: string | null },
): string {
  const { name, loginEmail, temporaryPassword, loginUrl, locale, templeName } = input;
  const email = loginEmail || "";
  if (locale === "hi") {
    return [
      `नमस्ते${name ? ` ${name}` : ""},`,
      `Tredeva Puja में ${templeName ? `${templeName} का ` : ""}मंदिर पोर्टल खाता तैयार है।`,
      "",
      `लॉगिन लिंक: ${loginUrl}`,
      ...(email ? [`ईमेल: ${email}`] : []),
      `अस्थायी पासवर्ड: ${temporaryPassword}`,
      "",
      "पहली बार लॉगिन करने पर आपको नया पासवर्ड बनाना होगा। यह जानकारी किसी के साथ साझा न करें।",
    ].join("\n");
  }
  return [
    `Namaste${name ? ` ${name}` : ""},`,
    `Your Tredeva Puja temple portal account${templeName ? ` for ${templeName}` : ""} is ready.`,
    "",
    `Login: ${loginUrl}`,
    ...(email ? [`Email: ${email}`] : []),
    `Temporary password: ${temporaryPassword}`,
    "",
    "You will be asked to set a new password the first time you sign in. Please do not share these details with anyone.",
  ].join("\n");
}
