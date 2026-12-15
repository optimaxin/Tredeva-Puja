"use client";

import { CheckIcon, CrownIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { ErrorNotice, useIdentityErrorMessage } from "@/components/account/feedback";
import { PhoneVerification } from "@/components/auth/phone-verification";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Link } from "@/i18n/navigation";
import { subscriptionsApi, type SubscriptionsApi } from "@/lib/api/subscriptions";
import { isIdentityApiError } from "@/lib/api/identity";
import { signInHref } from "@/lib/auth/safe-redirect";
import { BRAND_NAME } from "@/lib/brand";
import { newIdempotencyKey } from "@/lib/bookings/idempotency";
import { formatMoney } from "@/lib/bookings/money";
import {
  defaultCheckoutOpener,
  perMonthPaise,
  pollUntilPremium,
  startSubscription,
  yearlySavingPercent,
  type CheckoutOpener,
} from "@/lib/subscriptions/checkout";
import type { MySubscription, Plan } from "@/lib/subscriptions/types";
import { useSession } from "@/lib/session";
import { cn } from "@/lib/utils";

const THEME_COLOR = "#1b1464";
export const PERK_KEYS = ["library", "mantras", "resume", "bookmarks", "cancel"] as const;

type Flow =
  | { step: "idle" }
  | { step: "creating"; plan: string }
  | { step: "closed"; failure: string | null }
  | { step: "confirming" }
  | { step: "done" }
  | { step: "late" }
  | { step: "error"; error: unknown };

/**
 * /premium: perks, the plans and checkout. Razorpay Checkout opens in subscription mode with the
 * subscription id from POST /subscriptions; the popup's success callback is only a hint, so the
 * page polls GET /subscriptions/me until the webhook has made the viewer premium.
 */
export function PremiumView({
  plans,
  api = subscriptionsApi,
  checkout = defaultCheckoutOpener,
  poll = pollUntilPremium,
}: {
  plans: Plan[];
  api?: Pick<SubscriptionsApi, "me" | "subscribe" | "verify" | "plans">;
  checkout?: CheckoutOpener;
  poll?: typeof pollUntilPremium;
}) {
  const t = useTranslations("premium");
  const describe = useIdentityErrorMessage();
  const { status: sessionStatus, me } = useSession();
  const authenticated = sessionStatus === "authenticated";
  const [list, setList] = useState<Plan[]>(plans);
  const [mine, setMine] = useState<MySubscription | null>(null);
  const [flow, setFlow] = useState<Flow>({ step: "idle" });
  const aborted = useRef({ aborted: false });
  // One Idempotency-Key per attempt at a plan: a retry (popup closed, double click) reuses it, a
  // failure starts a new attempt. The server also returns the existing checkout for an unfinished
  // one of the same plan within 24 h.
  const attemptKey = useRef<{ plan: string; key: string } | null>(null);

  useEffect(() => {
    const signal = aborted.current;
    return () => {
      signal.aborted = true;
    };
  }, []);

  // The server may have had no plans (API down while building): ask again in the browser.
  useEffect(() => {
    if (plans.length > 0) return;
    api.plans().then(setList, () => undefined);
  }, [api, plans.length]);

  useEffect(() => {
    if (!authenticated) return;
    api.me().then(setMine, () => undefined);
  }, [api, authenticated]);

  const monthly = list.find((p) => p.period === "monthly");
  const yearly = list.find((p) => p.period === "yearly");
  const saving =
    monthly && yearly ? yearlySavingPercent(monthly.amountPaise, yearly.amountPaise) : 0;
  const working = flow.step === "creating" || flow.step === "confirming";

  async function subscribe(planCode: string) {
    if (working) return;
    setFlow({ step: "creating", plan: planCode });
    if (attemptKey.current?.plan !== planCode)
      attemptKey.current = { plan: planCode, key: newIdempotencyKey() };
    try {
      const result = await startSubscription({
        api,
        checkout,
        planCode,
        idempotencyKey: attemptKey.current.key,
        brandName: BRAND_NAME,
        description: t("checkoutDescription"),
        themeColor: THEME_COLOR,
        prefill: {
          name: me?.displayName ?? undefined,
          email: me?.email ?? undefined,
          contact: me?.phone ?? undefined,
        },
      });
      if (result.kind === "closed")
        return setFlow({ step: "closed", failure: result.failure });
      setFlow({ step: "confirming" });
      const outcome = await poll({ me: () => api.me(), signal: aborted.current });
      if (outcome.kind === "premium") {
        setMine(outcome.me);
        setFlow({ step: "done" });
      } else if (outcome.kind === "timeout") setFlow({ step: "late" });
    } catch (error) {
      attemptKey.current = null;
      setFlow({ step: "error", error });
    }
  }

  const isPremium = mine?.premium === true;
  // POST /subscriptions needs a verified phone: collect it here instead of failing at checkout.
  const needsPhone = authenticated && me !== null && !me.phoneVerified && !isPremium;

  return (
    <div className="flex flex-col gap-8">
      <ul className="grid gap-3 sm:grid-cols-2" aria-label={t("perksLabel")}>
        {PERK_KEYS.map((k) => (
          <li key={k} className="flex items-start gap-3 type-body text-ctx-body">
            <CheckIcon
              aria-hidden="true"
              className="mt-1 size-5 shrink-0 text-ctx-accent"
            />
            {t(`perks.${k}`)}
          </li>
        ))}
      </ul>

      <div role="status" aria-live="polite" className="flex flex-col gap-3">
        {flow.step === "confirming" ? (
          <p
            className="rounded-lg border border-gold/40 bg-gold/10 p-4 type-body-sm text-ctx-heading"
            data-testid="confirming"
          >
            {t("flow.confirming")}
          </p>
        ) : null}
        {flow.step === "done" || (isPremium && flow.step === "idle") ? (
          <div
            className="flex flex-col gap-3 rounded-lg border border-success/30 bg-success/10 p-4 type-body-sm text-success-ink"
            data-testid="premium-active"
          >
            <p>{flow.step === "done" ? t("flow.done") : t("flow.alreadyPremium")}</p>
            <div className="flex flex-wrap gap-2">
              <Button asChild size="sm" variant="primary-light">
                <Link href="/library">{t("flow.watch")}</Link>
              </Button>
              <Button asChild size="sm" variant="secondary-light">
                <Link href="/account/subscription">{t("flow.manage")}</Link>
              </Button>
            </div>
          </div>
        ) : null}
        {flow.step === "late" ? (
          <p className="rounded-lg border border-warning/40 bg-warning/10 p-4 type-body-sm text-warning-ink">
            {t("flow.late")}{" "}
            <Link href="/account/subscription" className="underline">
              {t("flow.manage")}
            </Link>
          </p>
        ) : null}
        {flow.step === "closed" ? (
          <p className="rounded-lg border border-warning/40 bg-warning/10 p-4 type-body-sm text-warning-ink">
            {flow.failure ? t("flow.failed", { reason: flow.failure }) : t("flow.closed")}
          </p>
        ) : null}
        {flow.step === "error" ? (
          <ErrorNotice>
            {isIdentityApiError(flow.error) &&
            flow.error.code === "SUBSCRIPTION_EXISTS" ? (
              <>
                {describe(flow.error)}{" "}
                <Link href="/account/subscription" className="underline">
                  {t("flow.manage")}
                </Link>
              </>
            ) : (
              describe(flow.error)
            )}
          </ErrorNotice>
        ) : null}
      </div>

      {needsPhone ? (
        <Card className="flex flex-col gap-3" data-testid="premium-phone">
          <PhoneVerification
            heading={t("phone.title")}
            description={t("phone.description")}
            onVerified={() => {}}
          />
        </Card>
      ) : null}

      {list.length === 0 ? (
        <p className="type-body text-ctx-body" data-testid="no-plans">
          {t("noPlans")}
        </p>
      ) : (
        <div className="grid gap-6 md:grid-cols-2">
          {[monthly, yearly].map((plan) =>
            plan ? (
              <PlanCard
                key={plan.code}
                plan={plan}
                featured={plan.period === "yearly"}
                saving={plan.period === "yearly" ? saving : 0}
                busy={flow.step === "creating" && flow.plan === plan.code}
                disabled={working || isPremium || needsPhone}
                authenticated={authenticated}
                signedOutStatus={sessionStatus}
                onChoose={() => void subscribe(plan.code)}
              />
            ) : null,
          )}
        </div>
      )}
      <p className="max-w-[680px] type-body-sm text-ctx-muted">{t("fineprint")}</p>
    </div>
  );
}

function PlanCard({
  plan,
  featured,
  saving,
  busy,
  disabled,
  authenticated,
  signedOutStatus,
  onChoose,
}: {
  plan: Plan;
  featured: boolean;
  saving: number;
  busy: boolean;
  disabled: boolean;
  authenticated: boolean;
  signedOutStatus: string;
  onChoose: () => void;
}) {
  const t = useTranslations("premium.plan");
  const yearly = plan.period === "yearly";
  return (
    <Card
      className={cn(
        "flex flex-col gap-4",
        featured && "border-gold/60 shadow-card-hover",
      )}
      data-testid={`plan-${plan.period}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="type-h3 text-ctx-heading">{t(yearly ? "yearly" : "monthly")}</h2>
        {featured && saving > 0 ? (
          <Badge variant="gold">
            <CrownIcon aria-hidden="true" />
            {t("save", { percent: saving })}
          </Badge>
        ) : null}
      </div>
      <p className="type-numeral text-[2.5rem] leading-none text-ctx-accent">
        {formatMoney(plan.amountPaise)}
        <span className="ml-2 type-body-sm text-ctx-muted">
          {t(yearly ? "perYear" : "perMonth")}
        </span>
      </p>
      {yearly ? (
        <p className="type-body-sm text-ctx-muted">
          {t("perMonthEquivalent", {
            price: formatMoney(perMonthPaise("yearly", plan.amountPaise)),
          })}
        </p>
      ) : (
        <p className="type-body-sm text-ctx-muted">{t("cancelAnytime")}</p>
      )}
      {authenticated ? (
        <Button
          variant={featured ? "primary-light" : "secondary-light"}
          onClick={onChoose}
          disabled={disabled}
          loading={busy}
          loadingLabel={t("starting")}
          className="mt-auto w-full"
        >
          {t("choose")}
        </Button>
      ) : signedOutStatus === "loading" ? (
        <Button variant="secondary-light" disabled className="mt-auto w-full">
          {t("choose")}
        </Button>
      ) : (
        <Button
          asChild
          variant={featured ? "primary-light" : "secondary-light"}
          className="mt-auto w-full"
        >
          <Link href={signInHref("/premium")}>{t("signIn")}</Link>
        </Button>
      )}
    </Card>
  );
}
