/** The message an admin sends to a new pandit. Pure, so it can be tested and localised. */
export interface ShareTextInput {
  name: string | null;
  loginEmail: string;
  temporaryPassword: string;
  loginUrl: string;
  locale: "en" | "hi";
}

export function buildShareText({
  name,
  loginEmail,
  temporaryPassword,
  loginUrl,
  locale,
}: ShareTextInput): string {
  if (locale === "hi") {
    return [
      `नमस्ते${name ? ` ${name}` : ""},`,
      "Tredeva Puja में आपका पंडित खाता तैयार है।",
      "",
      `लॉगिन लिंक: ${loginUrl}`,
      `ईमेल: ${loginEmail}`,
      `अस्थायी पासवर्ड: ${temporaryPassword}`,
      "",
      "पहली बार लॉगिन करने पर आपको नया पासवर्ड बनाना होगा। यह जानकारी किसी के साथ साझा न करें।",
    ].join("\n");
  }
  return [
    `Namaste${name ? ` ${name}` : ""},`,
    "Your Tredeva Puja pandit account is ready.",
    "",
    `Login: ${loginUrl}`,
    `Email: ${loginEmail}`,
    `Temporary password: ${temporaryPassword}`,
    "",
    "You will be asked to set a new password the first time you sign in. Please do not share these details with anyone.",
  ].join("\n");
}

/** Builds the sign-in URL on this site for the given locale. */
export function buildLoginUrl(origin: string, locale: string, next = "/pandit"): string {
  return `${origin.replace(/\/+$/, "")}/${locale}/sign-in?next=${encodeURIComponent(next)}`;
}
