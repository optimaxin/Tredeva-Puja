"use client";

import { ShieldAlertIcon } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import {
  ErrorNotice,
  ListSkeleton,
  SuccessNotice,
  useIdentityErrorMessage,
} from "@/components/account/feedback";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Select, Textarea } from "@/components/ui/field";
import { ReasonAction } from "@/components/phase9/reason-action";
import { labelOr } from "@/components/phase9/labels";
import { shortId } from "@/components/phase9/short-id";
import {
  adminDispatchApi,
  TRUST_FLAG_KINDS,
  TRUST_STATUSES,
  type AdminDispatchApi,
  type TrustFlag,
  type TrustFlagDetail,
  type TrustFlagKind,
  type TrustFlagStatus,
} from "@/lib/api/admin-dispatch";
import { trustOpsApi, type TrustOpsApi } from "@/lib/api/trust-ops";
import { formatDateTimeIst } from "@/lib/bookings/time";

type Api = Pick<AdminDispatchApi, "trust">;
type OpsApi = Pick<TrustOpsApi, "propose">;

const STATUS_TONE = {
  open: "warning",
  reviewed: "success",
  dismissed: "neutral",
} as const;

/** The matched categories from `evidence` (never raw text), as a list of strings. */
export function evidenceCategories(evidence: Record<string, unknown>): string[] {
  const value = evidence.categories;
  return Array.isArray(value)
    ? value.filter((v): v is string => typeof v === "string")
    : [];
}

function FlagBadges({ flag }: { flag: TrustFlag }) {
  const t = useTranslations("admin.trust");
  return (
    <>
      {flag.severity === "high" ? (
        <Badge variant="error">{t("severity.high")}</Badge>
      ) : null}
      <Badge variant={STATUS_TONE[flag.status]}>{t(`status.${flag.status}`)}</Badge>
    </>
  );
}

function Categories({ evidence }: { evidence: Record<string, unknown> }) {
  const t = useTranslations("admin.trust");
  const categories = evidenceCategories(evidence);
  if (categories.length === 0) return <>{t("noCategories")}</>;
  return (
    <>
      {categories
        .map((c) =>
          t.has(`categories.${c}` as "categories.phone")
            ? t(`categories.${c}` as "categories.phone")
            : c,
        )
        .join(", ")}
    </>
  );
}

/**
 * What a flag found. Contact-sharing flags list the matched categories; the Phase 9 kinds carry
 * counts and ids only, shown as `name: value` pairs (never free text).
 */
function EvidenceSummary({
  kind,
  evidence,
}: {
  kind: TrustFlagKind;
  evidence: Record<string, unknown>;
}) {
  const t = useTranslations("admin.trust");
  if (kind === "contact_sharing") return <Categories evidence={evidence} />;
  const pairs = Object.entries(evidence).filter(
    ([, v]) => typeof v === "number" || typeof v === "string" || typeof v === "boolean",
  );
  if (pairs.length === 0) return <>{t("noCategories")}</>;
  return (
    <>
      {pairs
        .map(
          ([k, v]) =>
            `${labelOr(t, `evidence.${k}`, k)}: ${typeof v === "string" && v.length > 12 ? shortId(v) : String(v)}`,
        )
        .join(", ")}
    </>
  );
}

function ProposePenalty({ flag, ops }: { flag: TrustFlagDetail; ops: OpsApi }) {
  const t = useTranslations("admin.trust.penalty");
  const [done, setDone] = useState(false);
  if (flag.status !== "reviewed" || !flag.subjectPanditId) return null;
  return (
    <Card className="flex flex-col gap-3" data-testid="propose-penalty">
      <h3 className="type-h3 text-ctx-heading">{t("title")}</h3>
      <p className="type-body-sm text-ctx-body">{t("body")}</p>
      {done ? (
        <SuccessNotice message={t("proposed")} />
      ) : (
        <div>
          <ReasonAction
            label={t("propose")}
            reasonLabel={t("reason")}
            confirmText={t("confirm")}
            minLength={3}
            maxLength={1000}
            variant="primary-light"
            onSubmit={async (reason) => {
              await ops.propose(flag.id, reason);
              setDone(true);
            }}
          />
        </div>
      )}
    </Card>
  );
}

function ResolveForm({
  flag,
  api,
  onResolved,
}: {
  flag: TrustFlag;
  api: Api;
  onResolved: (flag: TrustFlag) => void;
}) {
  const t = useTranslations("admin.trust.resolve");
  const describe = useIdentityErrorMessage();
  const [status, setStatus] = useState<"reviewed" | "dismissed">("reviewed");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      onResolved(await api.trust.resolve(flag.id, { status, note }));
    } catch (e) {
      setError(describe(e));
      setBusy(false);
    }
  }

  return (
    <Card variant="cream" className="flex flex-col gap-4" data-testid="resolve-form">
      <h3 className="type-h3 text-ctx-heading">{t("title")}</h3>
      <Field label={t("outcome")}>
        {(p) => (
          <Select
            {...p}
            value={status}
            onChange={(e) =>
              setStatus(e.target.value === "dismissed" ? "dismissed" : "reviewed")
            }
          >
            <option value="reviewed">{t("reviewed")}</option>
            <option value="dismissed">{t("dismissed")}</option>
          </Select>
        )}
      </Field>
      <Field label={t("note")} hint={t("noteHint")}>
        {(p) => (
          <Textarea
            {...p}
            rows={3}
            maxLength={500}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        )}
      </Field>
      {error ? <ErrorNotice>{error}</ErrorNotice> : null}
      <Button
        variant="primary-light"
        className="self-start"
        onClick={() => void submit()}
        loading={busy}
        loadingLabel={t("saving")}
      >
        {t("submit")}
      </Button>
    </Card>
  );
}

function FlagPanel({
  id,
  api,
  ops,
  onBack,
  onChanged,
}: {
  id: string;
  api: Api;
  ops: OpsApi;
  onBack: () => void;
  onChanged: () => void;
}) {
  const t = useTranslations("admin.trust");
  const locale = useLocale();
  const describe = useIdentityErrorMessage();
  const [flag, setFlag] = useState<TrustFlagDetail | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let cancelled = false;
    api.trust.get(id).then(
      (f) => !cancelled && (setFlag(f), setError(null)),
      (e: unknown) => !cancelled && setError(e),
    );
    return () => {
      cancelled = true;
    };
  }, [api, id, version]);

  const back = (
    <Button variant="secondary-light" size="sm" className="self-start" onClick={onBack}>
      ← {t("back")}
    </Button>
  );
  if (error && !flag)
    return (
      <div className="flex flex-col gap-4">
        {back}
        <ErrorNotice onRetry={() => setVersion((n) => n + 1)} retryLabel={t("retry")}>
          {t("loadError")} {describe(error)}
        </ErrorNotice>
      </div>
    );
  if (!flag)
    return (
      <div className="flex flex-col gap-4">
        {back}
        <ListSkeleton rows={2} label={t("loading")} />
      </div>
    );

  return (
    <div className="flex flex-col gap-6">
      {back}
      <Card className="flex flex-col gap-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="type-h2 text-ctx-heading">
              {flag.bookingCode ??
                (flag.subjectPanditId
                  ? t("aboutPandit", { id: shortId(flag.subjectPanditId) })
                  : t("unknownBooking"))}
            </h2>
            <p className="type-body-sm text-ctx-muted">
              {t(`kind.${flag.kind}`)} · {formatDateTimeIst(flag.createdAt, locale)}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <FlagBadges flag={flag} />
          </div>
        </div>
        <p className="type-body text-ctx-body">
          {flag.kind === "contact_sharing" ? t("matched") : t("evidenceLabel")}:{" "}
          <EvidenceSummary kind={flag.kind} evidence={flag.evidence} />
        </p>
        <SuccessNotice message={message} />
      </Card>

      {flag.kind === "contact_sharing" ? (
        <Card className="flex flex-col gap-3" data-testid="flag-original">
          <h3 className="flex items-center gap-2 type-h3 text-ctx-heading">
            <ShieldAlertIcon aria-hidden="true" className="size-6 text-ctx-accent" />
            {t("original")}
          </h3>
          <p className="type-body-sm text-ctx-muted">{t("auditNote")}</p>
          {flag.message ? (
            flag.message.body !== null ? (
              <>
                <p className="type-body-sm text-ctx-muted">
                  {t(`sender.${flag.message.senderRole}`)} ·{" "}
                  {formatDateTimeIst(flag.message.createdAt, locale)}
                </p>
                <p className="rounded-lg border border-ctx-line bg-cream p-4 type-body [overflow-wrap:anywhere] whitespace-pre-wrap text-ctx-body">
                  {flag.message.body}
                </p>
              </>
            ) : (
              <p className="type-body-sm text-ctx-muted">{t("purged")}</p>
            )
          ) : (
            <p className="type-body-sm text-ctx-muted">{t("noMessage")}</p>
          )}
        </Card>
      ) : null}

      {flag.status === "open" ? (
        <ResolveForm
          flag={flag}
          api={api}
          onResolved={(updated) => {
            setFlag({ ...flag, ...updated });
            setMessage(t("resolved"));
            onChanged();
          }}
        />
      ) : (
        <Card className="flex flex-col gap-2" data-testid="flag-resolution">
          <h3 className="type-h3 text-ctx-heading">{t("resolution")}</h3>
          <p className="type-body-sm text-ctx-body">
            {t(`status.${flag.status}`)}
            {flag.reviewedAt ? ` · ${formatDateTimeIst(flag.reviewedAt, locale)}` : ""}
          </p>
          {flag.reviewNote ? (
            <p className="type-body-sm [overflow-wrap:anywhere] whitespace-pre-wrap text-ctx-body">
              {flag.reviewNote}
            </p>
          ) : null}
        </Card>
      )}
      <ProposePenalty flag={flag} ops={ops} />
    </div>
  );
}

type ListData =
  | { status: "loading" }
  | { status: "ready"; items: TrustFlag[]; nextCursor: string | null }
  | { status: "error"; error: unknown };

/** /admin/trust: contact-sharing flags to review (`trust.review`). */
export function TrustAdmin({
  api = adminDispatchApi,
  ops = trustOpsApi,
}: {
  api?: Api;
  ops?: OpsApi;
}) {
  const t = useTranslations("admin.trust");
  const locale = useLocale();
  const describe = useIdentityErrorMessage();
  const [filter, setFilter] = useState<TrustFlagStatus | "">("open");
  const [kind, setKind] = useState<TrustFlagKind | "">("");
  const [state, setState] = useState<ListData>({ status: "loading" });
  const [selected, setSelected] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [moreBusy, setMoreBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api.trust.list({ status: filter || undefined, kind: kind || undefined }).then(
      (page) =>
        !cancelled &&
        setState({ status: "ready", items: page.items, nextCursor: page.nextCursor }),
      (error: unknown) => !cancelled && setState({ status: "error", error }),
    );
    return () => {
      cancelled = true;
    };
  }, [api, filter, kind, version]);

  async function loadMore() {
    if (state.status !== "ready" || !state.nextCursor) return;
    setMoreBusy(true);
    try {
      const page = await api.trust.list({
        status: filter || undefined,
        kind: kind || undefined,
        cursor: state.nextCursor,
      });
      setState({
        status: "ready",
        items: [...state.items, ...page.items],
        nextCursor: page.nextCursor,
      });
    } catch (error) {
      setState({ status: "error", error });
    } finally {
      setMoreBusy(false);
    }
  }

  if (selected)
    return (
      <FlagPanel
        id={selected}
        api={api}
        ops={ops}
        onBack={() => setSelected(null)}
        onChanged={() => setVersion((n) => n + 1)}
      />
    );

  return (
    <div className="flex flex-col gap-6">
      <header>
        <h1 className="type-h1 text-ctx-heading">{t("title")}</h1>
        <p className="mt-3 max-w-2xl type-lead text-ctx-body">{t("lead")}</p>
      </header>
      <div className="grid max-w-xl gap-4 sm:grid-cols-2">
        <Field label={t("kindFilter")}>
          {(p) => (
            <Select
              {...p}
              value={kind}
              onChange={(e) => {
                const v = e.target.value;
                setState({ status: "loading" });
                setKind(TRUST_FLAG_KINDS.find((k) => k === v) ?? "");
              }}
            >
              <option value="">{t("allKinds")}</option>
              {TRUST_FLAG_KINDS.map((k) => (
                <option key={k} value={k}>
                  {t(`kind.${k}`)}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label={t("filter")}>
          {(p) => (
            <Select
              {...p}
              value={filter}
              onChange={(e) => {
                const v = e.target.value;
                setState({ status: "loading" });
                setFilter(TRUST_STATUSES.find((s) => s === v) ?? "");
              }}
            >
              <option value="">{t("all")}</option>
              {TRUST_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {t(`status.${s}`)}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>
      {state.status === "loading" ? <ListSkeleton label={t("loading")} /> : null}
      {state.status === "error" ? (
        <ErrorNotice
          onRetry={() => {
            setState({ status: "loading" });
            setVersion((n) => n + 1);
          }}
          retryLabel={t("retry")}
        >
          {t("loadError")} {describe(state.error)}
        </ErrorNotice>
      ) : null}
      {state.status === "ready" && state.items.length === 0 ? (
        <p className="type-body text-ctx-muted" data-testid="trust-empty">
          {t("empty")}
        </p>
      ) : null}
      {state.status === "ready" && state.items.length > 0 ? (
        <>
          <ul className="flex flex-col gap-3">
            {state.items.map((f) => (
              <li key={f.id}>
                <Card
                  className="flex flex-wrap items-center justify-between gap-3"
                  data-testid={`flag-${f.id}`}
                >
                  <div className="min-w-0">
                    <p className="type-label [overflow-wrap:anywhere] text-ctx-heading">
                      {f.bookingCode ??
                        (f.subjectPanditId
                          ? t("aboutPandit", { id: shortId(f.subjectPanditId) })
                          : t("unknownBooking"))}{" "}
                      · {t(`kind.${f.kind}`)}
                    </p>
                    <p className="type-body-sm text-ctx-muted">
                      {formatDateTimeIst(f.createdAt, locale)} ·{" "}
                      <EvidenceSummary kind={f.kind} evidence={f.evidence} />
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    <FlagBadges flag={f} />
                    <Button
                      size="sm"
                      variant="secondary-light"
                      onClick={() => setSelected(f.id)}
                    >
                      {t("open")}
                    </Button>
                  </div>
                </Card>
              </li>
            ))}
          </ul>
          {state.nextCursor ? (
            <Button
              variant="secondary-light"
              className="self-center"
              onClick={() => void loadMore()}
              loading={moreBusy}
              loadingLabel={t("loading")}
            >
              {t("loadMore")}
            </Button>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
