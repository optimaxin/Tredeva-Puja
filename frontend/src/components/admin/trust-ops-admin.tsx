"use client";

import { useLocale, useTranslations } from "next-intl";
import { useCallback, useState } from "react";
import {
  ErrorNotice,
  ListSkeleton,
  SuccessNotice,
  useIdentityErrorMessage,
} from "@/components/account/feedback";
import { useResource } from "@/components/account/use-resource";
import { labelOr, todayIst, UUID_RE } from "@/components/phase9/labels";
import { ListFrame } from "@/components/phase9/list-frame";
import { PlaceholderBanner } from "@/components/phase9/placeholder-banner";
import { ReasonAction } from "@/components/phase9/reason-action";
import { shortId } from "@/components/phase9/short-id";
import { usePagedList } from "@/components/phase9/use-paged-list";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import {
  PENALTY_STATUSES,
  SHOP_OUTCOMES,
  SHOP_STATUSES,
  type AnomalyRunResult,
  type MysteryShop,
  type Penalty,
  type PenaltyStatus,
  type ShopOutcome,
  type ShopStatus,
  type TrustOpsApi,
  type TrustRules,
  type TrustRulesView,
} from "@/lib/api/trust-ops";
import { formatMoney } from "@/lib/bookings/money";
import { formatDate } from "@/components/pandit/format";
import { formatDateTimeIst } from "@/lib/bookings/time";
import {
  bpsToPercentText,
  paiseToRupeeText,
  parseIntIn,
  parsePercentToBps,
  parseRupeesAllowZero,
} from "@/lib/phase9/forms";
import { effectivePermissions, hasPermission } from "@/lib/permissions";
import { useSession } from "@/lib/session";

// ------------------------------------------------------------------------------------ mystery shops
function ShopForm({
  api,
  onCreated,
}: {
  api: Pick<TrustOpsApi, "createShop">;
  onCreated: () => void;
}) {
  const t = useTranslations("adminTrustOps.shops.form");
  const describe = useIdentityErrorMessage();
  const [pandit, setPandit] = useState("");
  const [booking, setBooking] = useState("");
  const [shopper, setShopper] = useState("");
  const [due, setDue] = useState("");
  const [checklist, setChecklist] = useState("");
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [today] = useState(() => todayIst());

  const panditOk = UUID_RE.test(pandit.trim());
  const bookingOk = booking.trim() === "" || UUID_RE.test(booking.trim());
  const shopperOk = UUID_RE.test(shopper.trim());
  const dueOk = /^\d{4}-\d{2}-\d{2}$/.test(due) && due >= today;
  const checkOk = checklist.trim() !== "";

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setShown(true);
    if (!(panditOk && bookingOk && shopperOk && dueOk && checkOk)) return;
    setBusy(true);
    setError(null);
    try {
      await api.createShop({
        panditId: pandit.trim(),
        ...(booking.trim() ? { bookingId: booking.trim() } : {}),
        shopperUserId: shopper.trim(),
        dueDate: due,
        checklist: checklist.trim(),
      });
      setPandit("");
      setBooking("");
      setShopper("");
      setDue("");
      setChecklist("");
      setShown(false);
      setNotice(t("created"));
      onCreated();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="flex flex-col gap-3" data-testid="shop-form">
      <h2 className="type-h3 text-ctx-heading">{t("title")}</h2>
      <p className="type-body-sm text-ctx-body">{t("body")}</p>
      <form onSubmit={submit} noValidate className="grid gap-4 sm:grid-cols-2">
        <Field
          label={t("pandit")}
          hint={t("idHint")}
          error={shown && !panditOk ? t("problem.id") : undefined}
          required
        >
          {(p) => (
            <Input {...p} value={pandit} onChange={(e) => setPandit(e.target.value)} />
          )}
        </Field>
        <Field
          label={t("shopper")}
          hint={t("idHint")}
          error={shown && !shopperOk ? t("problem.id") : undefined}
          required
        >
          {(p) => (
            <Input {...p} value={shopper} onChange={(e) => setShopper(e.target.value)} />
          )}
        </Field>
        <Field
          label={t("booking")}
          hint={t("bookingHint")}
          error={shown && !bookingOk ? t("problem.id") : undefined}
        >
          {(p) => (
            <Input {...p} value={booking} onChange={(e) => setBooking(e.target.value)} />
          )}
        </Field>
        <Field
          label={t("due")}
          error={shown && !dueOk ? t("problem.due") : undefined}
          required
        >
          {(p) => (
            <Input
              {...p}
              type="date"
              min={today}
              value={due}
              onChange={(e) => setDue(e.target.value)}
            />
          )}
        </Field>
        <Field
          label={t("checklist")}
          error={shown && !checkOk ? t("problem.checklist") : undefined}
          required
          className="sm:col-span-2"
        >
          {(p) => (
            <Textarea
              {...p}
              rows={3}
              maxLength={2000}
              value={checklist}
              onChange={(e) => setChecklist(e.target.value)}
            />
          )}
        </Field>
        <div className="sm:col-span-2">
          <Button
            type="submit"
            variant="primary-light"
            size="sm"
            loading={busy}
            loadingLabel={t("creating")}
          >
            {t("create")}
          </Button>
        </div>
      </form>
      {error ? <ErrorNotice>{describe(error)}</ErrorNotice> : null}
      <SuccessNotice message={notice} />
    </Card>
  );
}

function OutcomeBox({
  shop,
  api,
  onDone,
}: {
  shop: MysteryShop;
  api: Pick<TrustOpsApi, "shopOutcome">;
  onDone: () => void;
}) {
  const t = useTranslations("adminTrustOps.shops.outcome");
  const describe = useIdentityErrorMessage();
  const [outcome, setOutcome] = useState<ShopOutcome | "">("");
  const [notes, setNotes] = useState("");
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setShown(true);
    if (!outcome) return;
    setBusy(true);
    setError(null);
    try {
      await api.shopOutcome(shop.id, {
        outcome,
        ...(notes.trim() ? { notes: notes.trim() } : {}),
      });
      onDone();
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  }
  return (
    <form
      onSubmit={submit}
      noValidate
      className="flex flex-col gap-3 rounded-lg border border-ctx-line p-4"
      aria-label={t("title")}
    >
      <Field
        label={t("label")}
        error={shown && !outcome ? t("problem") : undefined}
        required
      >
        {(p) => (
          <Select
            {...p}
            value={outcome}
            onChange={(e) => setOutcome(e.target.value as ShopOutcome | "")}
          >
            <option value="">{t("choose")}</option>
            {SHOP_OUTCOMES.map((o) => (
              <option key={o} value={o}>
                {t(`values.${o}`)}
              </option>
            ))}
          </Select>
        )}
      </Field>
      {outcome === "fail" ? (
        <p className="type-body-sm text-warning-ink">{t("failWarning")}</p>
      ) : null}
      <Field label={t("notes")}>
        {(p) => (
          <Textarea
            {...p}
            rows={2}
            maxLength={1000}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        )}
      </Field>
      {error ? <ErrorNotice>{describe(error)}</ErrorNotice> : null}
      <div>
        <Button
          type="submit"
          variant="primary-light"
          size="sm"
          loading={busy}
          loadingLabel={t("saving")}
        >
          {t("submit")}
        </Button>
      </div>
    </form>
  );
}

const SHOP_TONE: Record<ShopStatus, "warning" | "success" | "neutral"> = {
  assigned: "warning",
  done: "success",
  cancelled: "neutral",
};

export function ShopsTab({
  api,
}: {
  api: Pick<TrustOpsApi, "shops" | "createShop" | "shopOutcome" | "cancelShop">;
}) {
  const t = useTranslations("adminTrustOps.shops");
  const locale = useLocale();
  const [status, setStatus] = useState<ShopStatus | "">("assigned");
  const [recording, setRecording] = useState<string | null>(null);
  const list = usePagedList<MysteryShop>(status, (cursor) =>
    api.shops({ status: status || undefined, cursor }),
  );
  return (
    <div className="flex flex-col gap-6">
      <ShopForm api={api} onCreated={list.reload} />
      <Field label={t("filter")} className="max-w-xs">
        {(p) => (
          <Select
            {...p}
            value={status}
            onChange={(e) => setStatus(e.target.value as ShopStatus | "")}
          >
            <option value="">{t("any")}</option>
            {SHOP_STATUSES.map((s) => (
              <option key={s} value={s}>
                {t(`status.${s}`)}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <ListFrame
        state={list.state}
        retry={list.retry}
        more={list.more}
        moreBusy={list.moreBusy}
        moreError={list.moreError}
        empty={t("empty")}
        render={(items) => (
          <ul className="flex flex-col gap-3" data-testid="shops-list">
            {items.map((s) => (
              <li key={s.id}>
                <Card className="flex flex-col gap-3" data-testid={`shop-${s.id}`}>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <p className="type-label text-ctx-heading">
                      {t("row", {
                        pandit: shortId(s.panditId),
                        due: formatDate(s.dueDate, locale),
                      })}
                    </p>
                    <div className="flex items-center gap-2">
                      {s.outcome ? (
                        <Badge
                          variant={
                            s.outcome === "pass"
                              ? "success"
                              : s.outcome === "fail"
                                ? "error"
                                : "neutral"
                          }
                        >
                          {t(`outcome.values.${s.outcome}`)}
                        </Badge>
                      ) : null}
                      <Badge variant={SHOP_TONE[s.status] ?? "neutral"}>
                        {labelOr(t, `status.${s.status}`, s.status)}
                      </Badge>
                    </div>
                  </div>
                  <p className="type-body-sm [overflow-wrap:anywhere] whitespace-pre-wrap text-ctx-body">
                    {s.checklist}
                  </p>
                  <p className="type-body-sm text-ctx-muted">
                    {t("shopper", { shopper: shortId(s.shopperUserId) })}
                    {s.completedAt
                      ? ` · ${formatDateTimeIst(s.completedAt, locale)}`
                      : ""}
                  </p>
                  {s.notes ? (
                    <p className="type-body-sm [overflow-wrap:anywhere] text-ctx-body">
                      {s.notes}
                    </p>
                  ) : null}
                  {s.status === "assigned" ? (
                    <div className="flex flex-wrap items-start gap-2">
                      <Button
                        variant="primary-light"
                        size="sm"
                        onClick={() => setRecording(recording === s.id ? null : s.id)}
                      >
                        {t("record")}
                      </Button>
                      <ReasonAction
                        label={t("cancel")}
                        reason="none"
                        confirmText={t("cancelConfirm")}
                        onSubmit={async () => {
                          await api.cancelShop(s.id);
                          list.reload();
                        }}
                      />
                    </div>
                  ) : null}
                  {recording === s.id ? (
                    <OutcomeBox shop={s} api={api} onDone={list.reload} />
                  ) : null}
                </Card>
              </li>
            ))}
          </ul>
        )}
      />
    </div>
  );
}

// ------------------------------------------------------------------------------------ penalties
const PENALTY_TONE: Record<PenaltyStatus, "warning" | "success" | "neutral"> = {
  proposed: "warning",
  approved: "success",
  rejected: "neutral",
};

function DecideBox({
  penalty,
  api,
  onDone,
}: {
  penalty: Penalty;
  api: Pick<TrustOpsApi, "decide">;
  onDone: () => void;
}) {
  const t = useTranslations("adminTrustOps.penalties.decide");
  const describe = useIdentityErrorMessage();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<"approve" | "reject" | null>(null);
  const [error, setError] = useState<unknown>(null);

  async function decide(decision: "approve" | "reject") {
    setBusy(decision);
    setError(null);
    try {
      await api.decide(penalty.id, {
        decision,
        ...(note.trim() ? { note: note.trim() } : {}),
      });
      onDone();
    } catch (err) {
      setError(err);
      setBusy(null);
    }
  }
  return (
    <div
      className="flex flex-col gap-3 rounded-lg border border-ctx-line p-4"
      data-testid="decide-box"
    >
      <p className="type-body-sm text-ctx-body">{t("fourEyes")}</p>
      <Field label={t("note")}>
        {(p) => (
          <Textarea
            {...p}
            rows={2}
            maxLength={1000}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        )}
      </Field>
      {error ? <ErrorNotice>{describe(error)}</ErrorNotice> : null}
      <div className="flex flex-wrap gap-2">
        <Button
          variant="primary-light"
          size="sm"
          onClick={() => void decide("approve")}
          loading={busy === "approve"}
          loadingLabel={t("saving")}
          disabled={busy !== null}
        >
          {t("approve")}
        </Button>
        <Button
          variant="secondary-light"
          size="sm"
          onClick={() => void decide("reject")}
          loading={busy === "reject"}
          loadingLabel={t("saving")}
          disabled={busy !== null}
        >
          {t("reject")}
        </Button>
      </div>
    </div>
  );
}

export function PenaltiesTab({
  api,
  canDecide,
}: {
  api: Pick<TrustOpsApi, "penalties" | "decide">;
  /** Holds `payouts.manage` (a different admin than the proposer is enforced by the API). */
  canDecide: boolean;
}) {
  const t = useTranslations("adminTrustOps.penalties");
  const locale = useLocale();
  const [status, setStatus] = useState<PenaltyStatus | "">("proposed");
  const [deciding, setDeciding] = useState<string | null>(null);
  const list = usePagedList<Penalty>(status, (cursor) =>
    api.penalties({ status: status || undefined, cursor }),
  );
  return (
    <div className="flex flex-col gap-6">
      <p className="type-body-sm text-ctx-body">{t("body")}</p>
      <Field label={t("filter")} className="max-w-xs">
        {(p) => (
          <Select
            {...p}
            value={status}
            onChange={(e) => setStatus(e.target.value as PenaltyStatus | "")}
          >
            <option value="">{t("any")}</option>
            {PENALTY_STATUSES.map((s) => (
              <option key={s} value={s}>
                {t(`status.${s}`)}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <ListFrame
        state={list.state}
        retry={list.retry}
        more={list.more}
        moreBusy={list.moreBusy}
        moreError={list.moreError}
        empty={t("empty")}
        render={(items) => (
          <ul className="flex flex-col gap-3" data-testid="penalties-list">
            {items.map((p) => (
              <li key={p.id}>
                <Card className="flex flex-col gap-3" data-testid={`penalty-${p.id}`}>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <p className="type-label text-ctx-heading">
                      {t("row", { pandit: shortId(p.panditId) })} ·{" "}
                      {p.kind
                        ? labelOr(t, `kind.${p.kind}`, p.kind)
                        : t("proposedStep", { step: p.proposedStep })}
                    </p>
                    <Badge variant={PENALTY_TONE[p.status] ?? "neutral"}>
                      {labelOr(t, `status.${p.status}`, p.status)}
                    </Badge>
                  </div>
                  <p className="type-body [overflow-wrap:anywhere] whitespace-pre-wrap text-ctx-body">
                    {p.reason}
                  </p>
                  <p className="type-body-sm text-ctx-muted">
                    {formatDateTimeIst(p.createdAt, locale)}
                    {p.deductionPaise !== null
                      ? ` · ${t("deduction", { amount: formatMoney(p.deductionPaise) })}`
                      : ""}
                    {p.decidedAt
                      ? ` · ${t("decidedOn", { date: formatDateTimeIst(p.decidedAt, locale) })}`
                      : ""}
                  </p>
                  {p.decisionNote ? (
                    <p className="type-body-sm text-ctx-body">{p.decisionNote}</p>
                  ) : null}
                  {p.status === "proposed" ? (
                    canDecide ? (
                      <>
                        <div>
                          <Button
                            variant="primary-light"
                            size="sm"
                            aria-expanded={deciding === p.id}
                            onClick={() => setDeciding(deciding === p.id ? null : p.id)}
                          >
                            {t("decide.open")}
                          </Button>
                        </div>
                        {deciding === p.id ? (
                          <DecideBox penalty={p} api={api} onDone={list.reload} />
                        ) : null}
                      </>
                    ) : (
                      <p className="type-body-sm text-ctx-muted">{t("needsPayouts")}</p>
                    )
                  ) : null}
                </Card>
              </li>
            ))}
          </ul>
        )}
      />
    </div>
  );
}

// ------------------------------------------------------------------------------------ rules
interface RulesDraft {
  rejectWindowDays: string;
  rejectMinOffers: string;
  rejectPercent: string;
  repeatMinCompleted: string;
  repeatWindowDays: string;
  repeatGapDays: string;
  penaltyWindowDays: string;
  penaltyStep1: string;
  penaltyStep2: string;
}
const draftOf = (r: TrustRules): RulesDraft => ({
  rejectWindowDays: String(r.rejectWindowDays),
  rejectMinOffers: String(r.rejectMinOffers),
  rejectPercent: bpsToPercentText(r.rejectRatioBps),
  repeatMinCompleted: String(r.repeatMinCompleted),
  repeatWindowDays: String(r.repeatWindowDays),
  repeatGapDays: String(r.repeatGapDays),
  penaltyWindowDays: String(r.penaltyWindowDays),
  penaltyStep1: paiseToRupeeText(r.penaltyStep1Paise),
  penaltyStep2: paiseToRupeeText(r.penaltyStep2Paise),
});
const MAX_PENALTY = 100_000_000;

/** Parses the draft into the API body, or returns the names of the invalid fields. */
export function parseRules(
  d: RulesDraft,
): { ok: true; rules: TrustRules } | { ok: false; bad: (keyof RulesDraft)[] } {
  const v = {
    rejectWindowDays: parseIntIn(d.rejectWindowDays, 1, 90),
    rejectMinOffers: parseIntIn(d.rejectMinOffers, 1, 1000),
    rejectRatioBps: parsePercentToBps(d.rejectPercent),
    repeatMinCompleted: parseIntIn(d.repeatMinCompleted, 1, 100),
    repeatWindowDays: parseIntIn(d.repeatWindowDays, 1, 730),
    repeatGapDays: parseIntIn(d.repeatGapDays, 1, 365),
    penaltyWindowDays: parseIntIn(d.penaltyWindowDays, 1, 730),
    penaltyStep1Paise: parseRupeesAllowZero(d.penaltyStep1, MAX_PENALTY),
    penaltyStep2Paise: parseRupeesAllowZero(d.penaltyStep2, MAX_PENALTY),
  };
  const field: Record<keyof typeof v, keyof RulesDraft> = {
    rejectWindowDays: "rejectWindowDays",
    rejectMinOffers: "rejectMinOffers",
    rejectRatioBps: "rejectPercent",
    repeatMinCompleted: "repeatMinCompleted",
    repeatWindowDays: "repeatWindowDays",
    repeatGapDays: "repeatGapDays",
    penaltyWindowDays: "penaltyWindowDays",
    penaltyStep1Paise: "penaltyStep1",
    penaltyStep2Paise: "penaltyStep2",
  };
  // A 0% reject ratio would flag everyone; the API allows 1..10000 bps.
  const invalid = (k: keyof typeof v) =>
    v[k] === null || (k === "rejectRatioBps" && v[k] === 0);
  const bad = (Object.keys(v) as (keyof typeof v)[]).filter(invalid).map((k) => field[k]);
  if (bad.length > 0) return { ok: false, bad };
  return { ok: true, rules: v as TrustRules };
}

function RulesForm({
  rules,
  api,
  onSaved,
}: {
  rules: TrustRulesView;
  api: Pick<TrustOpsApi, "saveRules">;
  onSaved: () => Promise<unknown> | void;
}) {
  const t = useTranslations("adminTrustOps.rules");
  const describe = useIdentityErrorMessage();
  const [draft, setDraft] = useState<RulesDraft>(() => draftOf(rules));
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const parsed = parseRules(draft);
  const bad = new Set(parsed.ok ? [] : parsed.bad);

  const num = (key: keyof RulesDraft, hint?: string) => (
    <Field
      label={t(`fields.${key}`)}
      hint={hint}
      error={shown && bad.has(key) ? t("problem") : undefined}
      required
    >
      {(p) => (
        <Input
          {...p}
          inputMode="decimal"
          value={draft[key]}
          onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
        />
      )}
    </Field>
  );

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setShown(true);
    if (!parsed.ok) return;
    setBusy(true);
    setError(null);
    try {
      await api.saveRules(parsed.rules);
      await onSaved();
      setShown(false);
      setNotice(t("saved"));
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={save}
      noValidate
      className="flex flex-col gap-6"
      data-testid="rules-form"
    >
      <fieldset className="grid gap-4 sm:grid-cols-3">
        <legend className="mb-2 type-label text-ctx-heading">{t("groups.reject")}</legend>
        {num("rejectWindowDays")}
        {num("rejectMinOffers")}
        {num("rejectPercent", t("percentHint"))}
      </fieldset>
      <fieldset className="grid gap-4 sm:grid-cols-3">
        <legend className="mb-2 type-label text-ctx-heading">{t("groups.repeat")}</legend>
        {num("repeatMinCompleted")}
        {num("repeatWindowDays")}
        {num("repeatGapDays")}
      </fieldset>
      <fieldset className="grid gap-4 sm:grid-cols-3">
        <legend className="mb-2 type-label text-ctx-heading">
          {t("groups.penalty")}
        </legend>
        {num("penaltyWindowDays")}
        {num("penaltyStep1", t("rupeesHint"))}
        {num("penaltyStep2", t("rupeesHint"))}
      </fieldset>
      {error ? <ErrorNotice>{describe(error)}</ErrorNotice> : null}
      <div>
        <Button
          type="submit"
          variant="primary-light"
          size="sm"
          loading={busy}
          loadingLabel={t("saving")}
        >
          {t("save")}
        </Button>
      </div>
      <SuccessNotice message={notice} />
    </form>
  );
}

function AnomalyRun({ api }: { api: Pick<TrustOpsApi, "runAnomalies"> }) {
  const t = useTranslations("adminTrustOps.anomalies");
  const describe = useIdentityErrorMessage();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [result, setResult] = useState<AnomalyRunResult | null>(null);
  async function run() {
    setBusy(true);
    setError(null);
    try {
      setResult(await api.runAnomalies());
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card className="flex flex-col gap-3" data-testid="anomaly-run">
      <h2 className="type-h3 text-ctx-heading">{t("title")}</h2>
      <p className="type-body-sm text-ctx-body">{t("body")}</p>
      <div>
        <Button
          variant="secondary-light"
          size="sm"
          onClick={() => void run()}
          loading={busy}
          loadingLabel={t("running")}
        >
          {t("run")}
        </Button>
      </div>
      {error ? <ErrorNotice>{describe(error)}</ErrorNotice> : null}
      {result ? (
        <ul
          className="flex flex-col gap-1 type-body-sm text-ctx-body"
          data-testid="anomaly-result"
          aria-label={t("result", { day: result.day })}
        >
          <li>
            {t("onlineRejecting", {
              found: result.onlineRejecting.found,
              created: result.onlineRejecting.created,
            })}
          </li>
          <li>
            {t("repeatThenDrop", {
              found: result.repeatThenDrop.found,
              created: result.repeatThenDrop.created,
            })}
          </li>
          <li className="text-ctx-muted">{t("idempotent")}</li>
        </ul>
      ) : null}
    </Card>
  );
}

export function RulesTab({
  api,
}: {
  api: Pick<TrustOpsApi, "rules" | "saveRules" | "runAnomalies">;
}) {
  const t = useTranslations("adminTrustOps.rules");
  const describe = useIdentityErrorMessage();
  const load = useCallback(() => api.rules(), [api]);
  const { state, reload, refresh } = useResource<TrustRulesView>(load);
  return (
    <div className="flex flex-col gap-6">
      {state.status === "loading" ? <ListSkeleton rows={2} label={t("loading")} /> : null}
      {state.status === "error" ? (
        <ErrorNotice onRetry={reload} retryLabel={t("retry")}>
          {describe(state.error)}
        </ErrorNotice>
      ) : null}
      {state.status === "ready" ? (
        <>
          {state.data.isPlaceholder ? (
            <PlaceholderBanner
              title={t("placeholderTitle")}
              body={t("placeholderBody")}
            />
          ) : null}
          <Card className="flex flex-col gap-4">
            <h2 className="type-h3 text-ctx-heading">{t("title")}</h2>
            <p className="type-body-sm text-ctx-body">
              {t("body", { version: state.data.version })}
            </p>
            {/* A new version remounts the form with the saved numbers. */}
            <RulesForm
              key={state.data.version}
              rules={state.data}
              api={api}
              onSaved={refresh}
            />
          </Card>
        </>
      ) : null}
      <AnomalyRun api={api} />
    </div>
  );
}

/** Whether the signed-in user may approve or reject a penalty (the API also needs a different admin). */
export function useCanDecidePenalties(): boolean {
  const { permissions, roles } = useSession();
  return hasPermission(effectivePermissions(roles, permissions), "payouts.manage");
}
