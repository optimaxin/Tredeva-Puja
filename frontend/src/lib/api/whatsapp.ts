/**
 * The signed-in user's WhatsApp consent (Phase 12b: GET/PUT /me/whatsapp). `available` is false while the channel is
 * switched off on the server: the app then shows nothing.
 */
import { createSender, type ApiOptions } from "./send";

export interface WhatsappConsent {
  available: boolean;
  hasVerifiedPhone: boolean;
  status: "opted_in" | "opted_out" | "none";
  changedAt: string | null;
}

export function createWhatsappApi(options: ApiOptions = {}) {
  const send = createSender(options);
  return {
    get: () => send<WhatsappConsent>("GET", "/me/whatsapp"),
    set: (optIn: boolean) =>
      send<WhatsappConsent>("PUT", "/me/whatsapp", { json: { optIn } }),
  };
}

export type WhatsappApi = ReturnType<typeof createWhatsappApi>;

export const whatsappApi: WhatsappApi = createWhatsappApi();
