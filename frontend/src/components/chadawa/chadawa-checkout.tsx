"use client";

import { ArrowLeftIcon, LockIcon } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ErrorNotice,
  ListSkeleton,
  useIdentityErrorMessage,
} from "@/components/account/feedback";
import { ChoiceCard } from "@/components/bookings/choice-card";
import { useNow } from "@/components/bookings/use-now";
import { SankalpFields } from "@/components/temples/sankalp-fields";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/field";
import { Section } from "@/components/ui/section";
import { Link } from "@/i18n/navigation";
import { errorCode } from "@/lib/api/bookings";
import { templesApi, type TemplesApi } from "@/lib/api/temples";
import { BRAND_NAME } from "@/lib/brand";
import { createIdempotencyKeys } from "@/lib/bookings/idempotency";
import { formatMoney } from "@/lib/bookings/money";
import {
  CheckoutLoadError,
  loadRazorpay,
  openCheckout,
  type CheckoutOutcome,
  type RazorpayOptions,
} from "@/lib/bookings/razorpay";
import { checkCustomAmount, offeringAmount } from "@/lib/temples/amount";
import { pickName, templeName } from "@/lib/temples/format";
import {
  payChadawa,
  quoteFromError,
  SCOPE_PAY,
  SCOPE_QUOTE,
} from "@/lib/temples/pay-flow";
import { cleanNames, serializeNames } from "@/lib/temples/sankalp";
import type {
  ChadawaQuote,
  ChadawaView,
  Offering,
  TempleSummary,
} from "@/lib/temples/types";
import { ChadawaQuoteCard, isPayable } from "./chadawa-quote";
import { ChadawaSuccess } from "./chadawa-success";

const THEME_COLOR = "#1b1464";
type Step = "temple" | "offering" | "sankalp" | "quote" | "success";
const STEPS = [
  "temple",
  "offering",
  "sankalp",
  "quote",
] as const satisfies readonly Step[];

type Loaded<T> =
  | { status: "loading" }
  | { status: "ready"; data: T }
  | { status: "error"; error: unknown };

type PayState =
  | { status: "idle" }
  | { status: "working" }
  | { status: "closed"; failure: string | null }
  | { status: "confirming"; reference: string }
  | { status: "refunded" }
  | { status: "error"; error: unknown };

/** Every bookable temple (one cursor-following read; a few dozen at launch). */
async function listAllTemples(api: Pick<TemplesApi, "list">): Promise<TempleSummary[]> {
  const items: TempleSummary[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 10; page++) {
    const r = await api.list({ cursor });
    items.push(...r.items);
    cursor = r.nextCursor;
    if (!cursor) break;
  }
  return items;
}

function StepProgress({ current }: { current: (typeof STEPS)[number] }) {
  const t = useTranslations("chadawa.flow");
  const index = STEPS.indexOf(current);
  return (
    <nav aria-label={t("progressLabel")} className="flex flex-col gap-2">
      <p className="type-label text-ctx-heading" data-testid="step-label">
        {t("stepLabel", { current: index + 1, total: STEPS.length })} ·{" "}
        {t(`steps.${current}`)}
      </p>
      <ol className="flex gap-1.5">
        {STEPS.map((step, i) => (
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
 * The chadawa checkout: choose a temple, an offering (and a custom amount inside its limits),
 * optional sankalp names, then the quote with the offering and the convenience fee as separate lines,
 * then Razorpay Checkout and the signature check, then the success screen. Rendered inside PhoneGate.
 */
export function ChadawaCheckout({
  api = templesApi,
  initialTempleSlug,
  initialOfferingId,
  checkout = async (
    options: Omit<RazorpayOptions, "handler" | "modal">,
  ): Promise<CheckoutOutcome> => openCheckout(await loadRazorpay(), options),
}: {
  api?: Pick<
    TemplesApi,
    "list" | "offerings" | "quote" | "pay" | "verify" | "fakeCapture" | "offeringsMine"
  >;
  initialTempleSlug?: string;
  initialOfferingId?: string;
  checkout?: (
    options: Omit<RazorpayOptions, "handler" | "modal">,
  ) => Promise<CheckoutOutcome>;
}) {
  const t = useTranslations("chadawa.flow");
  const locale = useLocale();
  const describe = useIdentityErrorMessage();
  const keys = useRef(createIdempotencyKeys()).current;

  const [step, setStep] = useState<Step>("temple");
  const [temples, setTemples] = useState<Loaded<TempleSummary[]>>({ status: "loading" });
  const [temple, setTemple] = useState<TempleSummary | null>(null);
  const [offerings, setOfferings] = useState<Loaded<Offering[]>>({ status: "loading" });
  const [offering, setOffering] = useState<Offering | null>(null);
  const [amountText, setAmountText] = useState("");
  const [names, setNames] = useState<string[]>([""]);
  const [filter, setFilter] = useState("");
  const [quote, setQuote] = useState<
    | { status: "idle" }
    | { status: "loading" }
    | { status: "ready"; quote: ChadawaQuote }
    | { status: "error"; error: unknown }
  >({ status: "idle" });
  const [pay, setPay] = useState<PayState>({ status: "idle" });
  const [paid, setPaid] = useState<ChadawaView | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const inFlight = useRef(false);
  const preselected = useRef(false);

  const chooseTemple = useCallback(
    (next: TempleSummary, wantedOfferingId?: string) => {
      setTemple(next);
      setOffering(null);
      setAmountText("");
      setQuote({ status: "idle" });
      setOfferings({ status: "loading" });
      setStep("offering");
      api.offerings(next.slug).then(
        (r) => {
          setOfferings({ status: "ready", data: r.items });
          const wanted = r.items.find((o) => o.id === wantedOfferingId);
          if (wanted) setOffering(wanted);
        },
        (error: unknown) => setOfferings({ status: "error", error }),
      );
    },
    [api],
  );

  // 1. Temples (the same public list the pages use). A link from a temple page (?temple=&offering=)
  // skips the choices already made, once, when the first answer arrives.
  const fetchTemples = useCallback(() => {
    listAllTemples(api).then(
      (data) => {
        setTemples({ status: "ready", data });
        if (!preselected.current && initialTempleSlug) {
          preselected.current = true;
          const found = data.find((x) => x.slug === initialTempleSlug);
          if (found) chooseTemple(found, initialOfferingId);
        }
      },
      (error: unknown) => setTemples({ status: "error", error }),
    );
  }, [api, chooseTemple, initialTempleSlug, initialOfferingId]);
  const loadTemples = useCallback(() => {
    setTemples({ status: "loading" });
    fetchTemples();
  }, [fetchTemples]);
  useEffect(() => {
    fetchTemples();
  }, [fetchTemples]);

  const amountPaise = offering ? offeringAmount(offering, amountText) : null;
  const amountCheck =
    offering && offering.amountPaise === null && amountText !== ""
      ? checkCustomAmount(amountText, offering)
      : null;

  const fetchQuote = useCallback(
    (fresh: boolean) => {
      if (!temple || !offering || amountPaise === null) return;
      const input = {
        templeId: temple.id,
        offeringId: offering.id,
        ...(offering.amountPaise === null ? { amountPaise } : {}),
        sankalpNames: serializeNames(names),
      };
      // A new quote after expiry needs a new key: the old key would replay the expired one.
      if (fresh) keys.rotate(SCOPE_QUOTE);
      setQuote({ status: "loading" });
      setPay({ status: "idle" });
      api.quote(input, keys.keyFor(SCOPE_QUOTE, input)).then(
        (q) => setQuote({ status: "ready", quote: q }),
        (error: unknown) => setQuote({ status: "error", error }),
      );
    },
    [api, keys, temple, offering, amountPaise, names],
  );

  const hasQuote = quote.status === "ready";
  const now = useNow(step === "quote" && hasQuote);
  const payable = quote.status === "ready" && isPayable(quote.quote, now);

  async function startPay() {
    if (inFlight.current || quote.status !== "ready" || !temple) return;
    inFlight.current = true;
    setPay({ status: "working" });
    try {
      const result = await payChadawa(
        { api, keys, checkout, brandName: BRAND_NAME, themeColor: THEME_COLOR },
        quote.quote,
        BRAND_NAME,
      );
      if (result.kind === "paid") {
        setPaid(result.view);
        setStep("success");
        return setPay({ status: "idle" });
      }
      if (result.kind === "closed")
        return setPay({ status: "closed", failure: result.failure });
      if (result.kind === "confirming")
        return setPay({ status: "confirming", reference: result.order.reference });
      if (result.kind === "refunded") return setPay({ status: "refunded" });
      if (errorCode(result.error) === "QUOTE_EXPIRED") {
        setNotice(t("quoteExpiredRefreshed"));
        keys.rotate(SCOPE_PAY);
        // The API already made the new quote (details.quote); only ask again if it did not send it.
        const fresh = quoteFromError(result.error);
        if (fresh) {
          setQuote({ status: "ready", quote: fresh });
          setPay({ status: "idle" });
        } else fetchQuote(true);
        return;
      }
      setPay({ status: "error", error: result.error });
    } finally {
      inFlight.current = false;
    }
  }

  // Warm up Checkout as soon as the quote shows (and only there).
  useEffect(() => {
    if (step === "quote") loadRazorpay().catch(() => undefined);
  }, [step]);

  const visibleTemples = useMemo(() => {
    if (temples.status !== "ready") return [];
    const q = filter.trim().toLocaleLowerCase();
    return q
      ? temples.data.filter((x) =>
          `${x.name} ${x.nameHi ?? ""} ${x.city}`.toLocaleLowerCase().includes(q),
        )
      : temples.data;
  }, [temples, filter]);

  const label = temple ? templeName(temple, locale) : "";
  const working = pay.status === "working";

  if (step === "success" && paid) {
    return (
      <Section
        variant="ivory"
        underNav
        size="compact"
        innerClassName="flex flex-col gap-6"
      >
        <ChadawaSuccess view={paid} />
      </Section>
    );
  }

  return (
    <Section variant="ivory" underNav size="compact" innerClassName="flex flex-col gap-6">
      <header className="flex flex-col gap-3">
        <Link
          href={temple ? `/temples/${temple.slug}` : "/chadava"}
          className="inline-flex min-h-11 items-center gap-2 type-body-sm text-ctx-muted hover:text-ctx-heading"
        >
          <ArrowLeftIcon aria-hidden="true" className="size-4" />
          {temple ? t("backToTemple") : t("backToChadava")}
        </Link>
        <h1 className="type-h1 text-ctx-heading">{t("title")}</h1>
      </header>
      <StepProgress current={step === "success" ? "quote" : step} />

      <Card className="max-w-3xl" data-testid={`step-${step}`}>
        {step === "temple" ? (
          <div className="flex flex-col gap-5">
            <h2 className="type-h2 text-ctx-heading">{t("temple.title")}</h2>
            {temples.status === "loading" ? <ListSkeleton label={t("loading")} /> : null}
            {temples.status === "error" ? (
              <ErrorNotice onRetry={loadTemples} retryLabel={t("retry")}>
                {t("temple.loadError")} {describe(temples.error)}
              </ErrorNotice>
            ) : null}
            {temples.status === "ready" && temples.data.length === 0 ? (
              <p className="type-body text-ctx-body" data-testid="no-temples">
                {t("temple.none")}
              </p>
            ) : null}
            {temples.status === "ready" && temples.data.length > 0 ? (
              <>
                {temples.data.length > 6 ? (
                  <Field label={t("temple.search")}>
                    {(p) => (
                      <Input
                        {...p}
                        type="search"
                        value={filter}
                        onChange={(e) => setFilter(e.target.value)}
                      />
                    )}
                  </Field>
                ) : null}
                <div
                  role="radiogroup"
                  aria-label={t("temple.title")}
                  className="flex flex-col gap-3"
                >
                  {visibleTemples.map((x) => (
                    <ChoiceCard
                      key={x.id}
                      name="temple"
                      value={x.id}
                      checked={temple?.id === x.id}
                      onChange={() => setTemple(x)}
                      title={templeName(x, locale)}
                    >
                      {[x.city, x.state].filter(Boolean).join(", ")}
                    </ChoiceCard>
                  ))}
                </div>
              </>
            ) : null}
          </div>
        ) : null}

        {step === "offering" && temple ? (
          <div className="flex flex-col gap-5">
            <div>
              <h2 className="type-h2 text-ctx-heading">{t("offering.title")}</h2>
              <p className="mt-2 type-body text-ctx-body">
                {t("offering.lead", { temple: label })}
              </p>
            </div>
            {offerings.status === "loading" ? (
              <ListSkeleton label={t("loading")} />
            ) : null}
            {offerings.status === "error" ? (
              <ErrorNotice
                onRetry={() => chooseTemple(temple, offering?.id)}
                retryLabel={t("retry")}
              >
                {describe(offerings.error)}
              </ErrorNotice>
            ) : null}
            {offerings.status === "ready" && offerings.data.length === 0 ? (
              <p className="type-body text-ctx-body" data-testid="no-offerings">
                {t("offering.none")}
              </p>
            ) : null}
            {offerings.status === "ready" && offerings.data.length > 0 ? (
              <div
                role="radiogroup"
                aria-label={t("offering.title")}
                className="flex flex-col gap-3"
              >
                {offerings.data.map((o) => (
                  <ChoiceCard
                    key={o.id}
                    name="offering"
                    value={o.id}
                    checked={offering?.id === o.id}
                    onChange={() => {
                      setOffering(o);
                      setAmountText("");
                      setQuote({ status: "idle" });
                    }}
                    title={pickName(o.name, o.nameHi, locale)}
                    aside={
                      o.amountPaise !== null
                        ? formatMoney(o.amountPaise)
                        : t("offering.customTag")
                    }
                  >
                    {pickName(o.description ?? "", o.descriptionHi, locale)}
                  </ChoiceCard>
                ))}
              </div>
            ) : null}
            {offering && offering.amountPaise === null ? (
              <Field
                label={t("offering.amountLabel")}
                hint={t("offering.amountHint", {
                  min: formatMoney(offering.minPaise),
                  max: formatMoney(offering.maxPaise),
                })}
                error={
                  amountCheck && !amountCheck.ok
                    ? t(`offering.problem.${amountCheck.problem}`, {
                        min: formatMoney(offering.minPaise),
                        max: formatMoney(offering.maxPaise),
                      })
                    : undefined
                }
                required
              >
                {(p) => (
                  <Input
                    {...p}
                    inputMode="decimal"
                    autoComplete="off"
                    value={amountText}
                    onChange={(e) => {
                      setAmountText(e.target.value);
                      setQuote({ status: "idle" });
                    }}
                  />
                )}
              </Field>
            ) : null}
          </div>
        ) : null}

        {step === "sankalp" ? <SankalpFields names={names} onChange={setNames} /> : null}

        {step === "quote" && temple && offering ? (
          <div className="flex flex-col gap-5">
            <div>
              <h2 className="type-h2 text-ctx-heading">{t("quote.title")}</h2>
              <p className="mt-2 type-body text-ctx-body">{t("quote.lead")}</p>
            </div>
            {notice ? (
              <p role="status" className="type-body-sm text-warning-ink">
                {notice}
              </p>
            ) : null}
            {quote.status === "loading" ? (
              <ListSkeleton rows={1} label={t("quote.loading")} />
            ) : null}
            {quote.status === "error" ? (
              <div className="flex flex-col gap-3">
                <ErrorNotice onRetry={() => fetchQuote(true)} retryLabel={t("retry")}>
                  {describe(quote.error)}
                </ErrorNotice>
                {errorCode(quote.error) === "TEMPLE_NOT_BOOKABLE" ? (
                  <Button
                    variant="secondary-light"
                    size="sm"
                    className="self-start"
                    onClick={() => {
                      setTemple(null);
                      setStep("temple");
                      loadTemples();
                    }}
                  >
                    {t("quote.chooseAnother")}
                  </Button>
                ) : null}
                {errorCode(quote.error) === "OFFERING_AMOUNT_INVALID" ? (
                  <Button
                    variant="secondary-light"
                    size="sm"
                    className="self-start"
                    onClick={() => setStep("offering")}
                  >
                    {t("quote.changeAmount")}
                  </Button>
                ) : null}
              </div>
            ) : null}
            {quote.status === "ready" ? (
              <>
                <dl
                  className="grid gap-1 type-body-sm text-ctx-muted"
                  data-testid="quote-summary"
                >
                  <div className="flex gap-2">
                    <dt className="font-medium text-ctx-heading">
                      {t("quote.forTemple")}
                    </dt>
                    <dd>{label}</dd>
                  </div>
                  <div className="flex gap-2">
                    <dt className="font-medium text-ctx-heading">
                      {t("quote.forOffering")}
                    </dt>
                    <dd>{pickName(offering.name, offering.nameHi, locale)}</dd>
                  </div>
                  {cleanNames(names).length > 0 ? (
                    <div className="flex gap-2">
                      <dt className="font-medium text-ctx-heading">
                        {t("quote.forNames")}
                      </dt>
                      <dd>{cleanNames(names).join(", ")}</dd>
                    </div>
                  ) : null}
                </dl>
                <Card variant="cream">
                  <ChadawaQuoteCard
                    quote={quote.quote}
                    templeLabel={label}
                    now={now}
                    onRefresh={() => fetchQuote(true)}
                  />
                </Card>
                <p className="flex gap-2 type-body-sm text-ctx-muted">
                  <LockIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                  {t("quote.secure")}
                </p>
              </>
            ) : null}

            <div role="status" aria-live="polite" className="flex flex-col gap-3">
              {pay.status === "working" ? (
                <p className="type-body text-ctx-body">{t("pay.working")}</p>
              ) : null}
              {pay.status === "closed" ? (
                <p className="rounded-lg border border-warning/40 bg-warning/10 p-4 type-body-sm text-warning-ink">
                  {pay.failure
                    ? t("pay.failed", { reason: pay.failure })
                    : t("pay.closed")}
                </p>
              ) : null}
              {pay.status === "confirming" ? (
                <Card
                  variant="cream"
                  className="flex flex-col gap-3"
                  data-testid="pay-confirming"
                >
                  <h3 className="type-h3 text-ctx-heading">{t("pay.confirmingTitle")}</h3>
                  <p className="type-body text-ctx-body">
                    {t("pay.confirmingBody", { reference: pay.reference })}
                  </p>
                  <Button
                    asChild
                    size="sm"
                    variant="primary-light"
                    className="self-start"
                  >
                    <Link href="/account/offerings">{t("pay.viewOfferings")}</Link>
                  </Button>
                </Card>
              ) : null}
              {pay.status === "refunded" ? (
                <Card
                  variant="cream"
                  className="flex flex-col gap-2"
                  data-testid="pay-refunded"
                >
                  <h3 className="type-h3 text-ctx-heading">{t("pay.refundedTitle")}</h3>
                  <p className="type-body text-ctx-body">{t("pay.refundedBody")}</p>
                </Card>
              ) : null}
            </div>
            {pay.status === "error" ? (
              <div className="flex flex-col gap-3">
                <ErrorNotice>
                  {pay.error instanceof CheckoutLoadError
                    ? t("pay.scriptFailed")
                    : describe(pay.error)}
                </ErrorNotice>
                {errorCode(pay.error) === "TEMPLE_NOT_BOOKABLE" ? (
                  <Button
                    variant="secondary-light"
                    size="sm"
                    className="self-start"
                    onClick={() => {
                      setTemple(null);
                      setStep("temple");
                      loadTemples();
                    }}
                  >
                    {t("quote.chooseAnother")}
                  </Button>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}
      </Card>

      <div className="flex max-w-3xl flex-col-reverse gap-3 sm:flex-row sm:justify-between">
        <Button
          variant="secondary-light"
          disabled={step === "temple" || working}
          onClick={() => {
            setNotice(null);
            setPay({ status: "idle" });
            setStep(STEPS[Math.max(0, (STEPS as readonly Step[]).indexOf(step) - 1)]!);
          }}
        >
          {t("back")}
        </Button>
        {step === "quote" ? (
          <Button
            variant="primary-light"
            onClick={() => void startPay()}
            loading={working}
            loadingLabel={t("pay.working")}
            disabled={
              !payable || pay.status === "confirming" || pay.status === "refunded"
            }
          >
            {t("pay.button", {
              total: quote.status === "ready" ? formatMoney(quote.quote.totalPaise) : "",
            }).trim()}
          </Button>
        ) : (
          <Button
            variant="primary-light"
            disabled={
              (step === "temple" && !temple) ||
              (step === "offering" && (!offering || amountPaise === null))
            }
            onClick={() => {
              if (step === "temple" && temple) chooseTemple(temple);
              else if (step === "offering") setStep("sankalp");
              else if (step === "sankalp") {
                setStep("quote");
                setNotice(null);
                fetchQuote(false);
              }
            }}
          >
            {step === "sankalp" ? t("toQuote") : t("continue")}
          </Button>
        )}
      </div>
    </Section>
  );
}
