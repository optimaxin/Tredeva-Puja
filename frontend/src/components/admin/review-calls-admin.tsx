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
import { ListFrame } from "@/components/phase9/list-frame";
import { ReasonAction } from "@/components/phase9/reason-action";
import { Tabs } from "@/components/phase9/tabs";
import { usePagedList } from "@/components/phase9/use-paged-list";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Select, Textarea } from "@/components/ui/field";
import {
  adminReviewsApi,
  REVIEW_CALL_STATUSES,
  type AdminReviewsApi,
  type CallOutcomeInput,
  type ReviewCall,
  type ReviewCallStatus,
  type ReviewScript,
} from "@/lib/api/reviews";
import { formatDateTimeIst } from "@/lib/bookings/time";
import { pickText } from "@/lib/catalog/format";

type Api = Pick<
  AdminReviewsApi,
  "calls" | "claim" | "release" | "skip" | "outcome" | "script" | "saveScript"
>;

const STATUS_TONE: Record<ReviewCallStatus, "success" | "warning" | "error" | "neutral"> =
  {
    pending: "warning",
    in_progress: "warning",
    done: "success",
    unreachable: "error",
    skipped: "neutral",
  };

type YesNo = "" | "yes" | "no";

function YesNoField({
  label,
  value,
  onChange,
  error,
}: {
  label: string;
  value: YesNo;
  onChange: (v: YesNo) => void;
  error?: string;
}) {
  const t = useTranslations("adminReviewCalls.outcome");
  return (
    <Field label={label} error={error} required>
      {(p) => (
        <Select {...p} value={value} onChange={(e) => onChange(e.target.value as YesNo)}>
          <option value="">{t("choose")}</option>
          <option value="yes">{t("yes")}</option>
          <option value="no">{t("no")}</option>
        </Select>
      )}
    </Field>
  );
}

/** The outcome form (decision 4): a reached call needs all four answers; flags are raised server side. */
export function OutcomeForm({
  call,
  api,
  onSaved,
}: {
  call: ReviewCall;
  api: Pick<AdminReviewsApi, "outcome">;
  onSaved: (call: ReviewCall) => void;
}) {
  const t = useTranslations("adminReviewCalls.outcome");
  const describe = useIdentityErrorMessage();
  const [reached, setReached] = useState<YesNo>("");
  const [satisfaction, setSatisfaction] = useState("");
  const [onTime, setOnTime] = useState<YesNo>("");
  const [shared, setShared] = useState<YesNo>("");
  const [money, setMoney] = useState<YesNo>("");
  const [concerns, setConcerns] = useState("");
  const [notes, setNotes] = useState("");
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const isReached = reached === "yes";
  const missing = (v: string) => shown && isReached && v === "";

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setShown(true);
    if (reached === "") return;
    if (
      isReached &&
      (satisfaction === "" || onTime === "" || shared === "" || money === "")
    )
      return;
    const body: CallOutcomeInput = {
      reached: isReached,
      ...(isReached
        ? {
            satisfaction: Number(satisfaction),
            onTime: onTime === "yes",
            contactSharedOffPlatform: shared === "yes",
            askedExtraMoney: money === "yes",
          }
        : {}),
      ...(concerns.trim() ? { qualityConcerns: concerns.trim() } : {}),
      ...(notes.trim() ? { notes: notes.trim() } : {}),
    };
    setBusy(true);
    setError(null);
    try {
      onSaved(await api.outcome(call.id, body));
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={submit}
      noValidate
      className="flex flex-col gap-4"
      data-testid="outcome-form"
    >
      <h3 className="type-h3 text-ctx-heading">{t("title")}</h3>
      <YesNoField
        label={t("reached")}
        value={reached}
        onChange={setReached}
        error={shown && reached === "" ? t("problem") : undefined}
      />
      {isReached ? (
        <>
          <Field
            label={t("satisfaction")}
            error={missing(satisfaction) ? t("problem") : undefined}
            required
          >
            {(p) => (
              <Select
                {...p}
                value={satisfaction}
                onChange={(e) => setSatisfaction(e.target.value)}
              >
                <option value="">{t("choose")}</option>
                {[1, 2, 3, 4, 5].map((n) => (
                  <option key={n} value={n}>
                    {t("score", { count: n })}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <YesNoField
            label={t("onTime")}
            value={onTime}
            onChange={setOnTime}
            error={missing(onTime) ? t("problem") : undefined}
          />
          <YesNoField
            label={t("shared")}
            value={shared}
            onChange={setShared}
            error={missing(shared) ? t("problem") : undefined}
          />
          <YesNoField
            label={t("money")}
            value={money}
            onChange={setMoney}
            error={missing(money) ? t("problem") : undefined}
          />
          {shared === "yes" || money === "yes" ? (
            <p
              role="status"
              className="type-body-sm text-warning-ink"
              data-testid="flag-warning"
            >
              {t("flagWarning")}
            </p>
          ) : null}
          <Field label={t("concerns")} hint={t("limit", { max: 1000 })}>
            {(p) => (
              <Textarea
                {...p}
                rows={3}
                maxLength={1000}
                value={concerns}
                onChange={(e) => setConcerns(e.target.value)}
              />
            )}
          </Field>
        </>
      ) : null}
      {reached !== "" ? (
        <Field label={t("notes")} hint={t("notesHint", { max: 1000 })}>
          {(p) => (
            <Textarea
              {...p}
              rows={3}
              maxLength={1000}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          )}
        </Field>
      ) : null}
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

function ScriptText({
  script,
}: {
  script: Pick<ReviewScript, "textEn" | "textHi" | "version">;
}) {
  const t = useTranslations("adminReviewCalls");
  const locale = useLocale();
  const first = locale === "hi" ? script.textHi : script.textEn;
  const second = locale === "hi" ? script.textEn : script.textHi;
  return (
    <div className="flex flex-col gap-3" data-testid="call-script">
      <p className="type-label text-ctx-muted">
        {t("script.version", { version: script.version })}
      </p>
      <p className="type-body [overflow-wrap:anywhere] whitespace-pre-wrap text-ctx-body">
        {first}
      </p>
      <details className="type-body-sm text-ctx-body">
        <summary className="min-h-11 cursor-pointer py-2">{t("script.other")}</summary>
        <p className="[overflow-wrap:anywhere] whitespace-pre-wrap">{second}</p>
      </details>
    </div>
  );
}

/** The panel for the caller's own in-progress call: who to ask about, the script, the outcome form. */
function CallPanel({
  call,
  initialScript,
  api,
  onDone,
  onReleased,
}: {
  call: ReviewCall;
  initialScript: ReviewScript | null;
  api: Pick<AdminReviewsApi, "script" | "outcome" | "release">;
  onDone: () => void;
  onReleased: () => void;
}) {
  const t = useTranslations("adminReviewCalls");
  const describe = useIdentityErrorMessage();
  const loadScript = useCallback(
    () => (initialScript ? Promise.resolve(initialScript) : api.script()),
    [api, initialScript],
  );
  const { state: script } = useResource<ReviewScript>(loadScript);
  const [saved, setSaved] = useState<ReviewCall | null>(null);
  const [error, setError] = useState<unknown>(null);

  if (saved)
    return (
      <div className="flex flex-col gap-3" data-testid="outcome-saved">
        <SuccessNotice
          message={
            saved.status === "unreachable"
              ? t("outcome.savedUnreachable")
              : t("outcome.saved")
          }
        />
        <Button
          variant="secondary-light"
          size="sm"
          className="self-start"
          onClick={onDone}
        >
          {t("outcome.next")}
        </Button>
      </div>
    );

  return (
    <div
      className="flex flex-col gap-5 rounded-lg border border-ctx-line p-4"
      data-testid="call-panel"
    >
      {call.customer ? (
        <p className="type-body text-ctx-heading" data-testid="call-customer">
          {t("customer", {
            name: call.customer.firstName ?? t("unknownName"),
            phone: call.customer.maskedPhone ?? "–",
          })}
        </p>
      ) : null}
      {script.status === "loading" ? (
        <ListSkeleton rows={1} label={t("loading")} />
      ) : null}
      {script.status === "error" ? (
        <ErrorNotice>{describe(script.error)}</ErrorNotice>
      ) : null}
      {script.status === "ready" ? <ScriptText script={script.data} /> : null}
      <OutcomeForm call={call} api={api} onSaved={setSaved} />
      {error ? <ErrorNotice>{describe(error)}</ErrorNotice> : null}
      <div>
        <Button
          variant="ghost"
          size="sm"
          onClick={async () => {
            try {
              await api.release(call.id);
              onReleased();
            } catch (e) {
              setError(e);
            }
          }}
        >
          {t("release")}
        </Button>
      </div>
    </div>
  );
}

function CallRow({
  call,
  api,
  reload,
}: {
  call: ReviewCall;
  api: Api;
  reload: () => void;
}) {
  const t = useTranslations("adminReviewCalls");
  const locale = useLocale();
  const describe = useIdentityErrorMessage();
  const [open, setOpen] = useState(false);
  const [claimedScript, setClaimedScript] = useState<ReviewScript | null>(null);
  const [claimed, setClaimed] = useState<ReviewCall | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const shown = claimed ?? call;
  const mine = shown.customer !== null && shown.status === "in_progress";

  async function claim() {
    setBusy(true);
    setError(null);
    try {
      const r = await api.claim(call.id);
      setClaimed(r.call);
      setClaimedScript({ ...r.script, createdAt: "" });
      setOpen(true);
    } catch (e) {
      setError(e);
      // Someone else took it: show the fresh queue.
      reload();
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="flex flex-col gap-3" data-testid={`call-${call.id}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="type-label [overflow-wrap:anywhere] text-ctx-heading">
            {call.bookingCode} ·{" "}
            {pickText(call.puja.nameEn, call.puja.nameHi, locale) || t("unknownPuja")}
          </p>
          <p className="type-body-sm text-ctx-muted">
            {t("pandit", { name: call.pandit.name ?? "–" })} ·{" "}
            {t("due", { date: formatDateTimeIst(call.dueBy, locale) })}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {call.overdue ? <Badge variant="error">{t("overdue")}</Badge> : null}
          <Badge variant={STATUS_TONE[shown.status]}>{t(`status.${shown.status}`)}</Badge>
        </div>
      </div>
      {call.attempts > 0 ? (
        <p className="type-body-sm text-ctx-muted">
          {t("attempts", { count: call.attempts })}
        </p>
      ) : null}
      {error ? <ErrorNotice>{describe(error)}</ErrorNotice> : null}
      <div className="flex flex-wrap gap-2">
        {shown.status === "pending" ? (
          <>
            <Button
              variant="primary-light"
              size="sm"
              onClick={() => void claim()}
              loading={busy}
              loadingLabel={t("claiming")}
            >
              {t("claim")}
            </Button>
            <ReasonAction
              label={t("skip")}
              reason="none"
              confirmText={t("skipConfirm")}
              onSubmit={async () => {
                await api.skip(call.id);
                reload();
              }}
            />
          </>
        ) : null}
        {mine && !open ? (
          <Button variant="primary-light" size="sm" onClick={() => setOpen(true)}>
            {t("continue")}
          </Button>
        ) : null}
      </div>
      {mine && open ? (
        <CallPanel
          call={shown}
          initialScript={claimedScript}
          api={api}
          onDone={reload}
          onReleased={reload}
        />
      ) : null}
      {shown.outcomes.length > 0 ? (
        <ul
          className="flex flex-col gap-1 type-body-sm text-ctx-body"
          aria-label={t("outcomes")}
        >
          {shown.outcomes.map((o) => (
            <li key={o.at}>
              {formatDateTimeIst(o.at, locale)} ·{" "}
              {o.reached
                ? t("outcomeReached", { score: o.satisfaction ?? "–" })
                : t("outcomeUnreached")}
              {o.contactSharedOffPlatform ? ` · ${t("flagShared")}` : ""}
              {o.askedExtraMoney ? ` · ${t("flagMoney")}` : ""}
            </li>
          ))}
        </ul>
      ) : null}
    </Card>
  );
}

function Queue({ api }: { api: Api }) {
  const t = useTranslations("adminReviewCalls");
  const [status, setStatus] = useState<ReviewCallStatus | "">("pending");
  const [overdue, setOverdue] = useState(false);
  const [mineOnly, setMineOnly] = useState(false);
  const key = `${status}|${overdue}|${mineOnly}`;
  const list = usePagedList<ReviewCall>(key, (cursor) =>
    api.calls({
      status: status || undefined,
      overdue,
      assignee: mineOnly ? "me" : undefined,
      cursor,
    }),
  );
  return (
    <div className="flex flex-col gap-6">
      <div className="grid items-end gap-4 sm:grid-cols-3">
        <Field label={t("filter.status")}>
          {(p) => (
            <Select
              {...p}
              value={status}
              onChange={(e) => setStatus(e.target.value as ReviewCallStatus | "")}
            >
              <option value="">{t("filter.any")}</option>
              {REVIEW_CALL_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {t(`status.${s}`)}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <label className="flex min-h-11 items-center gap-3 type-body text-ctx-body">
          <input
            type="checkbox"
            className="size-5"
            checked={overdue}
            onChange={(e) => setOverdue(e.target.checked)}
          />
          {t("filter.overdue")}
        </label>
        <label className="flex min-h-11 items-center gap-3 type-body text-ctx-body">
          <input
            type="checkbox"
            className="size-5"
            checked={mineOnly}
            onChange={(e) => setMineOnly(e.target.checked)}
          />
          {t("filter.mine")}
        </label>
      </div>
      <ListFrame
        state={list.state}
        retry={list.retry}
        more={list.more}
        moreBusy={list.moreBusy}
        moreError={list.moreError}
        empty={t("empty")}
        render={(items) => (
          <ul className="flex flex-col gap-3" data-testid="calls-list">
            {items.map((c) => (
              <li key={c.id}>
                <CallRow call={c} api={api} reload={list.reload} />
              </li>
            ))}
          </ul>
        )}
      />
    </div>
  );
}

function ScriptEditor({ api }: { api: Pick<AdminReviewsApi, "script" | "saveScript"> }) {
  const t = useTranslations("adminReviewCalls.script");
  const describe = useIdentityErrorMessage();
  const load = useCallback(() => api.script(), [api]);
  const { state, reload, refresh } = useResource<ReviewScript>(load);
  const [en, setEn] = useState<string | null>(null);
  const [hi, setHi] = useState<string | null>(null);
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);

  if (state.status === "loading") return <ListSkeleton rows={2} label={t("loading")} />;
  if (state.status === "error")
    return (
      <ErrorNotice onRetry={reload} retryLabel={t("retry")}>
        {describe(state.error)}
      </ErrorNotice>
    );
  const textEn = en ?? state.data.textEn;
  const textHi = hi ?? state.data.textHi;
  const ok = textEn.trim() !== "" && textHi.trim() !== "";

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setShown(true);
    if (!ok) return;
    setBusy(true);
    setError(null);
    try {
      await api.saveScript({ textEn: textEn.trim(), textHi: textHi.trim() });
      await refresh();
      setEn(null);
      setHi(null);
      setShown(false);
      setNotice(t("saved"));
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="flex flex-col gap-4" data-testid="script-editor">
      <h2 className="type-h3 text-ctx-heading">{t("title")}</h2>
      <p className="type-body-sm text-ctx-body">
        {t("body", { version: state.data.version })}
      </p>
      <form onSubmit={save} noValidate className="flex flex-col gap-4">
        <Field
          label={t("en")}
          error={shown && textEn.trim() === "" ? t("problem") : undefined}
          required
        >
          {(p) => (
            <Textarea
              {...p}
              rows={8}
              maxLength={5000}
              value={textEn}
              onChange={(e) => setEn(e.target.value)}
            />
          )}
        </Field>
        <Field
          label={t("hi")}
          error={shown && textHi.trim() === "" ? t("problem") : undefined}
          required
        >
          {(p) => (
            <Textarea
              {...p}
              rows={8}
              maxLength={5000}
              value={textHi}
              onChange={(e) => setHi(e.target.value)}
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
            {t("save")}
          </Button>
        </div>
      </form>
      <SuccessNotice message={notice} />
    </Card>
  );
}

/** /admin/review-calls: the queue, the claim, the script and the outcome form (`reviews.manage`). */
export function ReviewCallsAdmin({ api = adminReviewsApi }: { api?: Api }) {
  const t = useTranslations("adminReviewCalls");
  return (
    <div className="flex flex-col gap-6">
      <header>
        <h1 className="type-h1 text-ctx-heading">{t("title")}</h1>
        <p className="mt-3 max-w-2xl type-lead text-ctx-body">{t("lead")}</p>
      </header>
      <Tabs
        label={t("tabs.label")}
        tabs={[
          { key: "queue", label: t("tabs.queue"), render: () => <Queue api={api} /> },
          {
            key: "script",
            label: t("tabs.script"),
            render: () => <ScriptEditor api={api} />,
          },
        ]}
      />
    </div>
  );
}
