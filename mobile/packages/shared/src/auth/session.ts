import type { Sender } from "../api/sender";
import type { Me, Role } from "../api/types";

/** The platform supplies this (Firebase JS SDK or @react-native-firebase): shared code never imports Firebase. */
export interface TokenProvider {
  getIdToken(forceRefresh: boolean): Promise<string | null>;
}

/** POST /auth/session: idempotent, call right after every sign-in. Verifies the Firebase ID token server side. */
export const exchangeSession = (send: Sender): Promise<Me> => send<Me>("POST", "/auth/session");

/** GET /me: 404 USER_NOT_FOUND if the session was never created. */
export const fetchMe = (send: Sender): Promise<Me> => send<Me>("GET", "/me");

export const hasRole = (me: Me | null | undefined, role: Role): boolean =>
  !!me && (me.roles.includes(role) || me.roles.includes("super_admin"));

export type AppKind = "customer" | "pandit" | "temple";

/**
 * Whether a signed-in user may use this app. Customers: any signed-in account. Pandit app: the `pandit`
 * role (granted when the application is approved); temple app: `temple_admin`; a pandit with mustChangePassword gets 403
 * PASSWORD_CHANGE_REQUIRED from /pandit/* until the password is changed, surfaced separately.
 */
export function canUseApp(me: Me | null | undefined, app: AppKind): boolean {
  if (!me) return false;
  if (app === "customer") return true;
  // Temple app: the `temple_admin` role (portal accounts are issued by an admin; the active membership is checked by GET /temple/me).
  return hasRole(me, app === "temple" ? "temple_admin" : "pandit");
}
