"use client";

import { useTranslations } from "next-intl";
import { useEffect, type ReactNode } from "react";
import { Particles } from "@/components/art";
import { ErrorNotice, useIdentityErrorMessage } from "@/components/account/feedback";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Divider } from "@/components/ui/divider";
import { Section } from "@/components/ui/section";
import { Skeleton } from "@/components/ui/skeleton";
import { Link, usePathname, useRouter } from "@/i18n/navigation";
import { decideGate, type GateRequirement } from "@/lib/auth/route-gate";
import { panditSignInHref, signInHref, templeSignInHref } from "@/lib/auth/safe-redirect";
import { useAuth } from "@/lib/firebase";
import { useSession } from "@/lib/session";
import { useSignOut } from "./use-sign-out";

/**
 * Client-side route gate. UX only: it keeps signed-out visitors out of pages that would just
 * show errors (redirecting to /sign-in?next=...) and shows a 403 view to signed-in users
 * without the role. The API re-checks everything on every request.
 */
export function RouteGate({
  require: requirement,
  signInVariant = "customer",
  children,
}: {
  require: GateRequirement;
  /** Which login page signed-out visitors are sent to: the pandit portal has its own. */
  signInVariant?: "customer" | "pandit" | "temple";
  children: ReactNode;
}) {
  const t = useTranslations("auth.gate");
  const describe = useIdentityErrorMessage();
  const router = useRouter();
  const pathname = usePathname();
  const signOut = useSignOut();
  const { user, loading: authLoading, enabled } = useAuth();
  const session = useSession();

  const decision = decideGate({
    requirement,
    authEnabled: enabled,
    authLoading,
    hasUser: user !== null,
    sessionStatus: session.status,
    roles: session.roles,
    permissions: session.permissions,
    signingOut: session.signingOut,
  });

  useEffect(() => {
    if (decision !== "sign-in") return;
    const target = `${pathname}${window.location.search}`;
    router.replace(
      signInVariant === "pandit"
        ? panditSignInHref(target)
        : signInVariant === "temple"
          ? templeSignInHref(target)
          : signInHref(target),
    );
  }, [decision, pathname, router, signInVariant]);

  if (decision === "allow") return <>{children}</>;

  if (decision === "forbidden") {
    return (
      <Section
        variant="dark"
        gradient
        pattern="mandala"
        patternPosition="center"
        glow="bottom-left"
        size="hero"
        background={<Particles count={15} seed={7} />}
        innerClassName="flex flex-col items-center text-center"
        data-testid="forbidden"
      >
        <div className="enter flex max-w-2xl flex-col items-center gap-6">
          <Badge variant="gold">{t("forbiddenBadge")}</Badge>
          <h1 className="type-h1 text-ctx-heading">{t("forbiddenTitle")}</h1>
          <p className="type-lead text-ctx-body">{t("forbiddenBody")}</p>
          <Divider variant="lotus" className="my-2 w-64" />
          <div className="flex flex-wrap justify-center gap-3">
            <Button asChild size="lg">
              <Link href="/">{t("forbiddenHome")}</Link>
            </Button>
            <Button variant="secondary" size="lg" onClick={() => void signOut()}>
              {t("forbiddenSwitch")}
            </Button>
          </div>
        </div>
      </Section>
    );
  }

  if (decision === "error") {
    return (
      <Section variant="ivory" underNav size="compact">
        <div className="max-w-2xl">
          <h1 className="mb-6 type-h2 text-ctx-heading">{t("errorTitle")}</h1>
          <ErrorNotice onRetry={() => void session.refresh()} retryLabel={t("retry")}>
            {describe(session.error)}
          </ErrorNotice>
        </div>
      </Section>
    );
  }

  // loading, or sign-in (redirect in flight): a quiet placeholder, never the protected page.
  return (
    <Section variant="ivory" underNav size="compact" aria-busy="true">
      <p role="status" className="sr-only">
        {t("loading")}
      </p>
      <div aria-hidden="true" className="flex max-w-2xl flex-col gap-4">
        <Skeleton className="h-12 w-2/3" />
        <Skeleton className="h-6 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    </Section>
  );
}
