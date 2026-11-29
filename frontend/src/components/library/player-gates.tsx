"use client";

import { AlertTriangleIcon, LockIcon, VideoOffIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { ErrorNotice, useIdentityErrorMessage } from "@/components/account/feedback";
import { Button } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import { signInHref } from "@/lib/auth/safe-redirect";
import { formatMoney } from "@/lib/bookings/money";

/** Shown on 402 PREMIUM_REQUIRED. A paywall, never a player error. */
export function PaywallCard({
  plans,
}: {
  plans: { code: string; period: string; amountPaise: number }[];
}) {
  const t = useTranslations("library.paywall");
  const cheapest = plans.length
    ? plans.reduce((a, b) => (a.amountPaise <= b.amountPaise ? a : b))
    : null;
  return (
    <GateFrame data-testid="paywall-card">
      <LockIcon aria-hidden="true" className="size-10 text-gold" />
      <h2 className="type-h2 text-ctx-heading">{t("title")}</h2>
      <p className="max-w-md type-body text-ctx-body">{t("body")}</p>
      {cheapest ? (
        <p className="type-body-sm text-on-dark-muted">
          {t("from", {
            price: formatMoney(cheapest.amountPaise),
            period: t(cheapest.period === "yearly" ? "perYear" : "perMonth"),
          })}
        </p>
      ) : null}
      <Button asChild size="md">
        <Link href="/premium">{t("cta")}</Link>
      </Button>
    </GateFrame>
  );
}

/** 401 on a premium video: sign in first, then the entitlement check runs. */
export function SignInCard({ returnTo }: { returnTo: string }) {
  const t = useTranslations("library.signin");
  return (
    <GateFrame data-testid="signin-card">
      <LockIcon aria-hidden="true" className="size-10 text-gold" />
      <h2 className="type-h2 text-ctx-heading">{t("title")}</h2>
      <p className="max-w-md type-body text-ctx-body">{t("body")}</p>
      <Button asChild size="md">
        <Link href={signInHref(returnTo)}>{t("cta")}</Link>
      </Button>
    </GateFrame>
  );
}

export function UnavailableCard() {
  const t = useTranslations("library.unavailable");
  return (
    <GateFrame data-testid="unavailable-card">
      <VideoOffIcon aria-hidden="true" className="size-10 text-gold" />
      <h2 className="type-h2 text-ctx-heading">{t("title")}</h2>
      <p className="max-w-md type-body text-ctx-body">{t("body")}</p>
    </GateFrame>
  );
}

/** A real playback failure (after retries), with a retry. */
export function PlayerError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const t = useTranslations("library.player");
  const describe = useIdentityErrorMessage();
  return (
    <div className="absolute inset-0 z-20 flex items-center justify-center bg-indigo-deep/90 p-4">
      <div className="flex max-w-md flex-col items-center gap-3 text-center surface-dark">
        <AlertTriangleIcon aria-hidden="true" className="size-8 text-gold" />
        <ErrorNotice onRetry={onRetry} retryLabel={t("retry")}>
          {t("error")}{" "}
          {error && typeof error === "object" && "code" in (error as object)
            ? describe(error)
            : ""}
        </ErrorNotice>
      </div>
    </div>
  );
}

function GateFrame({
  children,
  ...rest
}: { children: React.ReactNode } & React.ComponentProps<"div">) {
  return (
    <div
      {...rest}
      className="surface-dark flex aspect-video min-h-64 w-full flex-col items-center justify-center gap-4 rounded-lg bg-grad-hero p-6 text-center"
    >
      {children}
    </div>
  );
}
