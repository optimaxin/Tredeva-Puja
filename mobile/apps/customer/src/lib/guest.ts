/**
 * Test-only "Continue as Guest": signs in to a shared test account whose credentials come from the build's env, never
 * from source. EXPO_PUBLIC_* values ship inside the bundle, so use a throwaway account with no real data.
 * The button is offered in every non-production build; without credentials it explains what to set.
 */
export const GUEST_EMAIL = process.env.EXPO_PUBLIC_GUEST_EMAIL?.trim() ?? "";
export const GUEST_PASSWORD = process.env.EXPO_PUBLIC_GUEST_PASSWORD ?? "";
export const GUEST_OFFERED = process.env.EXPO_PUBLIC_APP_ENV !== "production";
export const GUEST_CONFIGURED = !!GUEST_EMAIL && !!GUEST_PASSWORD;
