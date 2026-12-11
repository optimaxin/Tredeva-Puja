import { createContext, useCallback, useContext, useMemo, type ReactNode } from "react";
import { isApiError, parseErrorResponse, ApiError } from "@tredeva/shared";
import { appConfig, getFirebaseAuth, useAuth, useI18n } from "@tredeva/app-kit";
import { templeApi, type TempleApi } from "../api";
import { capabilitiesFor, type Capabilities } from "../lib/roles";
import type { TempleMe } from "../lib/types";
import { pickName, useT } from "../strings";
import { useLoad } from "./use-load";
import { Banner, BigButton, H1, Loading, Screen } from "../components/ui";

export interface PortalValue {
  me: TempleMe;
  caps: Capabilities;
  api: TempleApi;
  /** The temple's name for the current locale. */
  templeName: string;
  /** Re-reads GET /temple/me (a temple status change shows up without a restart). */
  reloadMe: () => Promise<void>;
}

const PortalContext = createContext<PortalValue | null>(null);

export function usePortal(): PortalValue {
  const v = useContext(PortalContext);
  if (!v) throw new Error("usePortal outside PortalProvider");
  return v;
}

/**
 * Loads GET /temple/me once the password gate has passed. 403 TEMPLE_ACCESS_DENIED (no active membership, a disabled
 * one) shows an explanation instead of the portal. UX only: the API resolves the temple from the membership on every call.
 */
export function PortalProvider({ enabled, children }: { enabled: boolean; children: ReactNode }) {
  const { send, signOut } = useAuth();
  const { locale } = useI18n();
  const { tp, tl, err } = useT();

  /** CSV text with the bearer token (the shared sender is JSON-only). One retry with a fresh token on 401. */
  const getText = useCallback(
    async (path: string): Promise<string> => {
      const auth = appConfig.firebase ? getFirebaseAuth(appConfig.firebase) : null;
      const once = async (force: boolean) => {
        const token = auth?.currentUser ? await auth.currentUser.getIdToken(force) : null;
        try {
          return await fetch(`${appConfig.apiUrl.replace(/\/+$/, "")}/api/v1${path}`, {
            headers: {
              Accept: "text/csv",
              "Accept-Language": locale,
              "X-Client-App": "temple",
              ...(token ? { Authorization: `Bearer ${token}` } : {}),
            },
          });
        } catch (cause) {
          throw new ApiError({ status: 0, code: "NETWORK_ERROR", message: cause instanceof Error ? cause.message : "Network error" });
        }
      };
      let res = await once(false);
      if (res.status === 401) res = await once(true);
      if (!res.ok) throw await parseErrorResponse(res);
      return res.text();
    },
    [locale],
  );

  const api = useMemo(() => templeApi(send, getText), [send, getText]);
  const load = useCallback(() => (enabled ? api.me() : Promise.resolve(null)), [api, enabled]);
  const { state, reload, refresh } = useLoad(load);
  const reloadMe = useCallback(async () => {
    await refresh();
  }, [refresh]);

  const data = enabled && state.status === "ready" ? state.data : null;
  const value = useMemo<PortalValue | null>(
    () => (data ? { me: data, caps: capabilitiesFor(data.user.portalRole, data.temple.status), api, templeName: pickName(data.temple.name, data.temple.nameHi, locale), reloadMe } : null),
    [data, api, locale, reloadMe],
  );

  // Not ready for the portal (signed out, forced password change): pass through, the Gate shows the right page.
  if (!enabled) return <PortalContext.Provider value={null}>{children}</PortalContext.Provider>;
  if (state.status === "loading") {
    return (
      <Screen scroll={false}>
        <Loading label={tl("loadingMe")} />
      </Screen>
    );
  }
  if (state.status === "error") {
    const denied = isApiError(state.error) && state.error.code === "TEMPLE_ACCESS_DENIED";
    return (
      <Screen>
        <H1>{denied ? tp("access.deniedTitle") : tp("access.errorTitle")}</H1>
        <Banner tone="error">{denied ? tp("access.deniedBody") : err(state.error)}</Banner>
        {denied ? null : <BigButton label={tp("access.retry")} onPress={reload} />}
        <BigButton variant="secondary" label={tp("access.signOut")} onPress={() => void signOut()} />
      </Screen>
    );
  }
  return <PortalContext.Provider value={value}>{children}</PortalContext.Provider>;
}
