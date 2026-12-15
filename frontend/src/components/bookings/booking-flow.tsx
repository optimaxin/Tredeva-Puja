"use client";

import { ArrowLeftIcon } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Container, Section } from "@/components/ui/section";
import { Link, useRouter } from "@/i18n/navigation";
import type { Address } from "@/lib/api/identity";
import type { BookablePuja } from "@/lib/bookings/bookable";
import { formatMoney } from "@/lib/bookings/money";
import { secondsUntil } from "@/lib/bookings/time";
import { stepsFor, type BookingLanguage, type StepKey } from "@/lib/bookings/stepper";
import { pickText } from "@/lib/catalog/format";
import { StepAddress } from "./step-address";
import { StepDetails } from "./step-details";
import { StepMode } from "./step-mode";
import { StepPay } from "./step-pay";
import { StepReview } from "./step-review";
import { StepSlot } from "./step-slot";
import { useBookingFlow } from "./use-booking-flow";
import { useNow } from "./use-now";
import { usePayment, type DropReason } from "./use-payment";

function StepProgress({ steps, current }: { steps: StepKey[]; current: StepKey }) {
  const t = useTranslations("booking.flow");
  const index = steps.indexOf(current);
  return (
    <nav aria-label={t("progressLabel")} className="flex flex-col gap-2">
      <p className="type-label text-ctx-heading" data-testid="step-label">
        {t("stepLabel", { current: index + 1, total: steps.length })} ·{" "}
        {t(`steps.${current}`)}
      </p>
      <ol className="flex gap-1.5">
        {steps.map((step, i) => (
          <li
            key={step}
            aria-current={step === current ? "step" : undefined}
            className={
              i <= index
                ? "h-1.5 flex-1 rounded-full bg-gold"
                : "h-1.5 flex-1 rounded-full bg-ink/15"
            }
          >
            <span className="sr-only">{t(`steps.${step}`)}</span>
          </li>
        ))}
      </ol>
    </nav>
  );
}

/**
 * The booking flow for one puja: mode, address (offline), slot, devotee details, review with the
 * itemised quote, then payment. The sticky bottom bar holds Back and the primary action so both
 * stay under the thumb on a phone. Rendered inside PhoneGate (signed in + verified phone).
 */
export function BookingFlow({ puja }: { puja: BookablePuja }) {
  const t = useTranslations("booking.flow");
  const locale = useLocale();
  const router = useRouter();
  const flow = useBookingFlow(puja, (locale === "hi" ? "hi" : "en") as BookingLanguage);
  const [addressText, setAddressText] = useState<string | null>(null);
  const { step, draft, quote } = flow;

  const onPaid = useCallback(
    (booking: { id: string }) => router.push(`/account/bookings/${booking.id}/booked`),
    [router],
  );
  // Leaving the payment window without paying (closed it, or the payment failed) lands on its own page.
  const onDropped = useCallback(
    (booking: { id: string }, reason: DropReason) =>
      router.push(`/account/bookings/${booking.id}/payment-dropped?reason=${reason}`),
    [router],
  );
  const payment = usePayment(flow, onPaid, onDropped, step === "pay");

  const reviewing = step === "review" && quote.status === "ready";
  const now = useNow(reviewing);
  const expired =
    quote.status === "ready" && secondsUntil(quote.quote.expiresAt, now) === 0;
  const steps = stepsFor(draft.mode);
  const name = pickText(puja.nameEn, puja.nameHi, locale);
  const working = payment.state.status === "working";

  const primary = (() => {
    if (step === "pay") {
      const total =
        quote.status === "ready" ? ` ${formatMoney(quote.quote.totalPaise)}` : "";
      return {
        label: `${t("pay.payNow")}${total}`,
        disabled:
          !flow.createInput ||
          payment.state.status === "not-configured" ||
          payment.state.status === "refunded",
        onClick: payment.pay,
        loading: working,
      };
    }
    return {
      label: step === "review" ? t("toPayment") : t("continue"),
      disabled:
        !flow.canContinue || (step === "review" && (quote.status !== "ready" || expired)),
      onClick: flow.goNext,
      loading: false,
    };
  })();

  return (
    <div>
      <Section
        variant="ivory"
        underNav
        size="compact"
        innerClassName="flex flex-col gap-6"
      >
        <header className="flex flex-col gap-3">
          <Link
            href={`/pujas/${puja.slug}`}
            className="inline-flex min-h-11 items-center gap-2 type-body-sm text-ctx-muted hover:text-ctx-heading"
          >
            <ArrowLeftIcon aria-hidden="true" className="size-4" />
            {t("backToPuja")}
          </Link>
          <h1 className="type-h1 text-ctx-heading">{t("title", { puja: name })}</h1>
        </header>

        <StepProgress steps={steps} current={step} />

        <Card className="max-w-3xl" data-testid={`step-${step}`}>
          {step === "mode" ? (
            <StepMode puja={puja} draft={draft} locale={locale} onChange={flow.update} />
          ) : null}
          {step === "address" ? (
            <StepAddress
              selectedId={draft.addressId}
              onSelect={(id: string, a: Address) => {
                setAddressText(`${a.line1}, ${a.city}, ${a.state} ${a.pincode}`);
                flow.update({ addressId: id });
              }}
            />
          ) : null}
          {step === "slot" ? (
            <StepSlot puja={puja} draft={draft} onChange={flow.update} />
          ) : null}
          {step === "details" ? (
            <StepDetails draft={draft} onChange={flow.update} />
          ) : null}
          {step === "review" ? (
            <StepReview
              puja={puja}
              draft={draft}
              quote={quote}
              addressText={addressText}
              now={now}
              onRefresh={() => flow.requote()}
              onChangeSlot={() => flow.goTo("slot")}
            />
          ) : null}
          {step === "pay" ? (
            <StepPay
              quote={quote.status === "ready" ? quote.quote : null}
              state={payment.state}
              pujaSlug={puja.slug}
              onChangeSlot={() => flow.goTo("slot")}
            />
          ) : null}
        </Card>
      </Section>

      <div className="pb-safe sticky bottom-0 z-40 border-t border-ink/10 bg-warm-white shadow-[0_-8px_24px_rgb(26_23_36/0.08)]">
        <Container className="flex min-h-[72px] items-center justify-between gap-3 py-3">
          <Button
            variant="secondary-light"
            onClick={flow.goBack}
            disabled={step === "mode" || working}
          >
            {t("back")}
          </Button>
          <Button
            variant="primary-light"
            className="flex-1 sm:flex-none"
            onClick={primary.onClick}
            disabled={primary.disabled}
            loading={primary.loading}
            loadingLabel={t("pay.working")}
          >
            {primary.label}
          </Button>
        </Container>
      </div>
    </div>
  );
}
