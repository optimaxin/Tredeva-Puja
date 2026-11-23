import { API_LOCALES, DISPLAY_NAME_MAX, type ApiLocale } from "@/lib/api/identity";

export type ProfileErrorKey = "required" | "tooLong";

export function validateDisplayName(value: string): ProfileErrorKey | null {
  const name = value.trim();
  if (name === "") return "required";
  if (name.length > DISPLAY_NAME_MAX) return "tooLong";
  return null;
}

export function isApiLocale(value: string): value is ApiLocale {
  return (API_LOCALES as readonly string[]).includes(value);
}
