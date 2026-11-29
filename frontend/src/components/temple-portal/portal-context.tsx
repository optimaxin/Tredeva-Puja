"use client";

import { useLocale, useTranslations } from "next-intl";
import { createContext, useCallback, useContext, useMemo, type ReactNode } from "react";
import { ErrorNotice, useIdentityErrorMessage } from "@/components/account/feedback";
import { useSignOut } from "@/components/auth/use-sign-out";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Section } from "@/components/ui/section";
import { Skeleton } from "@/components/ui/skeleton";
import { Link } from "@/i18n/navigation";
import { isIdentityApiError } from "@/lib/api/identity";
import { templePortalApi, type TemplePortalApi } from "@/lib/api/temple-portal";
import { capabilitiesFor, type Capabilities } from "@/lib/temple-portal/roles";
import type { TempleMe } from "@/lib/temple-portal/types";
import { pickName } from "@/lib/temples/format";
import { useLoad } from "./use-load";

export interface TemplePortalValue {
  me: TempleMe;
  caps: Capabilities;
  api: TemplePortalApi;
  /** The temple's name for the current locale. */
  templeName: string;
  /** Re-reads GET /temple/me (a temple status change shows up without a reload). */
  reloadMe: () => Promise<void>;
}

export const TemplePortalContext = createContext<TemplePortalValue | null>(null);

/** The portal's data (profile, role, API client). Throws outside the provider: programmer error. */
export function useTemplePortal(): TemplePortalValue {
  const value = useContext(TemplePortalContext);
  if (!value) throw new Error("useTemplePortal must be used inside TemplePortalProvider");
  return value;
}

/** Same, or null (the change-password page renders before the temple profile is available). */
export function useOptionalTemplePortal(): TemplePortalValue | null {
  return useContext(TemplePortalContext);
}

function Frame({ children }: { children: ReactNode }) {
  return (
    <Section variant="ivory" underNav size="compact" aria-busy="false">
      <div className="flex max-w-2xl flex-col gap-4">{children}</div>
    </Section>
  );
}

/**
 * Loads GET /temple/me once the password gate has passed. 403 TEMPLE_ACCESS_DENIED (no active
 * membership, a disabled one) shows an explanation instead of the portal. UX only: the API
 * resolves the temple from the membership on every call.
 */
export function TemplePortalProvider({
  api = templePortalApi,
  children,
}: {
  api?: TemplePortalApi;
  children: ReactNode;
}) {
  const t = useTranslations("templePortal.access");
  const locale = useLocale();
  const describe = useIdentityErrorMessage();
  const signOut = useSignOut();
  const load = useCallback(() => api.me(), [api]);
  const { state, reload, refresh } = useLoad(load);

  const reloadMe = useCallback(async () => {
    await refresh();
  }, [refresh]);

  const data = state.status === "ready" ? state.data : null;
  const value = useMemo<TemplePortalValue | null>(
    () =>
      data
        ? {
            me: data,
            caps: capabilitiesFor(data.user.portalRole, data.temple.status),
            api,
            templeName: pickName(data.temple.name, data.temple.nameHi, locale),
            reloadMe,
          }
        : null,
    [data, api, locale, reloadMe],
  );

  if (state.status === "loading") {
    return (
      <Frame>
        <div aria-busy="true" className="flex flex-col gap-4">
          <p role="status" className="sr-only">
            {t("loading")}
          </p>
          <Skeleton className="h-12 w-2/3" />
          <Skeleton className="h-40 w-full" />
        </div>
      </Frame>
    );
  }

  if (state.status === "error") {
    if (isIdentityApiError(state.error) && state.error.code === "TEMPLE_ACCESS_DENIED") {
      return (
        <Frame>
          <div data-testid="temple-access-denied" className="flex flex-col gap-4">
            <Badge variant="warning" className="self-start">
              {t("deniedBadge")}
            </Badge>
            <h1 className="type-h1 text-ctx-heading">{t("deniedTitle")}</h1>
            <p className="type-lead text-ctx-body">{t("deniedBody")}</p>
            <div className="flex flex-wrap gap-3">
              <Button variant="secondary-light" onClick={() => void signOut()}>
                {t("signOut")}
              </Button>
              <Button asChild variant="ghost">
                <Link href="/">{t("home")}</Link>
              </Button>
            </div>
          </div>
        </Frame>
      );
    }
    return (
      <Frame>
        <h1 className="type-h2 text-ctx-heading">{t("errorTitle")}</h1>
        <ErrorNotice onRetry={reload} retryLabel={t("retry")}>
          {describe(state.error)}
        </ErrorNotice>
      </Frame>
    );
  }

  return (
    <TemplePortalContext.Provider value={value}>{children}</TemplePortalContext.Provider>
  );
}
