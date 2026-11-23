"use client";

import { PlusIcon } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useMemo, useState, type FormEvent } from "react";
import {
  ErrorNotice,
  ListSkeleton,
  SuccessNotice,
  useIdentityErrorMessage,
} from "@/components/account/feedback";
import { useResource } from "@/components/account/use-resource";
import { formatDateTime } from "@/components/pandit/format";
import { useApiAction } from "@/components/pandit/use-api-action";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { MarkdownLite } from "@/components/ui/markdown-lite";
import {
  adminPoliciesApi,
  POLICY_KINDS,
  type AdminPolicy,
  type PolicyKind,
} from "@/lib/api/admin-policies";
import {
  emptyPolicyForm,
  formToPolicyInput,
  nextVersion,
  validatePolicyForm,
  type PolicyForm,
  type PolicyFormErrors,
} from "@/lib/admin/policy-form";

/** /admin/policies: every version of the pandit agreement, code of conduct and privacy policy. */
export function PoliciesAdmin() {
  const t = useTranslations("admin.policies");
  const locale = useLocale();
  const describe = useIdentityErrorMessage();
  const load = useCallback(() => adminPoliciesApi.list(), []);
  const { state, reload, refresh } = useResource<AdminPolicy[]>(load);
  const [creating, setCreating] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const grouped = useMemo(() => {
    if (state.status !== "ready") return [];
    return POLICY_KINDS.map((kind) => ({
      kind,
      versions: state.data
        .filter((p) => p.kind === kind)
        .sort((a, b) => b.version - a.version),
    })).filter((g) => g.versions.length > 0);
  }, [state]);

  if (creating) {
    return (
      <NewVersion
        existing={state.status === "ready" ? state.data : []}
        onCancel={() => setCreating(false)}
        onPublished={async (policy) => {
          setNotice(
            t("published", { kind: t(`kinds.${policy.kind}`), version: policy.version }),
          );
          setCreating(false);
          try {
            await refresh();
          } catch {
            reload();
          }
        }}
      />
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="type-h1 text-ctx-heading">{t("title")}</h1>
          <p className="mt-3 max-w-2xl type-lead text-ctx-body">{t("lead")}</p>
        </div>
        <Button
          onClick={() => {
            setNotice(null);
            setCreating(true);
          }}
        >
          <PlusIcon aria-hidden="true" className="size-4" />
          {t("newVersion")}
        </Button>
      </header>
      <SuccessNotice message={notice} />

      {state.status === "loading" ? (
        <ListSkeleton rows={3} label={t("loading")} />
      ) : state.status === "error" ? (
        <ErrorNotice onRetry={reload} retryLabel={t("retry")}>
          {describe(state.error)}
        </ErrorNotice>
      ) : grouped.length === 0 ? (
        <Card>
          <p className="type-body text-ctx-body">{t("empty")}</p>
        </Card>
      ) : (
        grouped.map((group) => (
          <section
            key={group.kind}
            aria-labelledby={`kind-${group.kind}`}
            className="flex flex-col gap-3"
          >
            <h2 id={`kind-${group.kind}`} className="type-h3 text-ctx-heading">
              {t(`kinds.${group.kind}`)}
            </h2>
            <ul className="flex flex-col gap-3">
              {group.versions.map((p, i) => (
                <li key={p.id}>
                  <Card
                    className="flex flex-col gap-3"
                    data-testid={`policy-${p.kind}-${p.version}`}
                  >
                    <div className="flex flex-wrap items-center gap-3">
                      <p className="type-h4 text-ctx-heading">
                        {t("version", { n: p.version })} · {p.titleEn}
                      </p>
                      {i === 0 ? <Badge variant="success">{t("latest")}</Badge> : null}
                      <Badge variant={p.required ? "gold" : "neutral"}>
                        {p.required ? t("required") : t("optional")}
                      </Badge>
                    </div>
                    <p className="type-body-sm text-ctx-muted">
                      {t("publishedOn", {
                        date: formatDateTime(p.effectiveAt ?? p.createdAt, locale),
                      })}
                      {" · "}
                      {p.bodyHi ? t("hasHindi") : t("noHindi")}
                    </p>
                    <details className="rounded-lg border border-ctx-line p-3">
                      <summary className="cursor-pointer type-label text-ctx-heading">
                        {t("read")}
                      </summary>
                      <MarkdownLite
                        source={p.bodyEn}
                        className="mt-3 max-h-80 overflow-y-auto"
                      />
                    </details>
                  </Card>
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
    </div>
  );
}

function NewVersion({
  existing,
  onCancel,
  onPublished,
}: {
  existing: readonly AdminPolicy[];
  onCancel: () => void;
  onPublished: (policy: AdminPolicy) => void | Promise<void>;
}) {
  const t = useTranslations("admin.policies");
  const action = useApiAction();
  const [form, setForm] = useState<PolicyForm>(emptyPolicyForm());
  const [errors, setErrors] = useState<PolicyFormErrors>({});
  const [confirming, setConfirming] = useState(false);
  const set = <K extends keyof PolicyForm>(key: K, value: PolicyForm[K]) => {
    setConfirming(false);
    setForm((f) => ({ ...f, [key]: value }));
  };
  const version = nextVersion(existing, form.kind);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const found = validatePolicyForm(form);
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    // Policies cannot be edited once published, so ask once before creating the version.
    if (!confirming) {
      setConfirming(true);
      return;
    }
    const r = await action.run(() => adminPoliciesApi.create(formToPolicyInput(form)));
    if (r.ok) await onPublished(r.value);
  }

  const err = (key: keyof PolicyFormErrors) =>
    errors[key]
      ? t(`errors.${key}.${errors[key]}` as "errors.titleEn.required")
      : undefined;

  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-6">
      <header>
        <h1 className="type-h1 text-ctx-heading">{t("newTitle")}</h1>
        <p className="mt-3 max-w-2xl type-lead text-ctx-body">{t("immutable")}</p>
      </header>

      <Card className="flex flex-col gap-5">
        <Field label={t("kind")}>
          {(p) => (
            <Select
              {...p}
              value={form.kind}
              onChange={(e) => set("kind", e.target.value as PolicyKind)}
            >
              {POLICY_KINDS.map((k) => (
                <option key={k} value={k}>
                  {t(`kinds.${k}`)}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label={t("titleEn")} required error={err("titleEn")}>
            {(p) => (
              <Input
                {...p}
                value={form.titleEn}
                onChange={(e) => set("titleEn", e.target.value)}
              />
            )}
          </Field>
          <Field label={t("titleHi")} error={err("titleHi")}>
            {(p) => (
              <Input
                {...p}
                lang="hi"
                value={form.titleHi}
                onChange={(e) => set("titleHi", e.target.value)}
              />
            )}
          </Field>
          <Field label={t("bodyEn")} required hint={t("bodyHint")} error={err("bodyEn")}>
            {(p) => (
              <Textarea
                {...p}
                className="min-h-64"
                value={form.bodyEn}
                onChange={(e) => set("bodyEn", e.target.value)}
              />
            )}
          </Field>
          <Field label={t("bodyHi")} hint={t("bodyHiHint")} error={err("bodyHi")}>
            {(p) => (
              <Textarea
                {...p}
                lang="hi"
                className="min-h-64"
                value={form.bodyHi}
                onChange={(e) => set("bodyHi", e.target.value)}
              />
            )}
          </Field>
        </div>
        <label className="flex min-h-11 items-center gap-3 type-body text-ctx-heading">
          <input
            type="checkbox"
            className="size-5 accent-[var(--color-gold)]"
            checked={form.required}
            onChange={(e) => set("required", e.target.checked)}
          />
          {t("requiredLabel")}
        </label>
      </Card>

      <Card className="flex flex-col gap-4" aria-labelledby="preview-title">
        <h2 id="preview-title" className="type-h3 text-ctx-heading">
          {t("preview")}
        </h2>
        <div className="grid gap-6 sm:grid-cols-2">
          <PreviewPane
            label={t("previewEn")}
            title={form.titleEn}
            body={form.bodyEn}
            empty={t("previewEmpty")}
          />
          <PreviewPane
            label={t("previewHi")}
            title={form.titleHi}
            body={form.bodyHi}
            empty={t("previewEmpty")}
            lang="hi"
          />
        </div>
      </Card>

      {confirming ? (
        <div
          role="alert"
          className="rounded-lg border border-gold/50 bg-gold/10 p-4 type-body-sm text-ctx-heading"
        >
          {t("confirm", { kind: t(`kinds.${form.kind}`), version })}
        </div>
      ) : null}
      {action.error ? <ErrorNotice>{action.error}</ErrorNotice> : null}

      <div className="flex flex-wrap gap-3">
        <Button type="submit" disabled={action.busy}>
          {action.busy
            ? t("publishing")
            : confirming
              ? t("confirmPublish", { version })
              : t("publish", { version })}
        </Button>
        <Button type="button" variant="ghost" disabled={action.busy} onClick={onCancel}>
          {t("cancel")}
        </Button>
      </div>
    </form>
  );
}

function PreviewPane({
  label,
  title,
  body,
  empty,
  lang,
}: {
  label: string;
  title: string;
  body: string;
  empty: string;
  lang?: string;
}) {
  return (
    <div
      lang={lang}
      className="flex flex-col gap-3 rounded-lg border border-ctx-line p-4"
    >
      <p className="type-eyebrow text-ctx-muted">{label}</p>
      {title.trim() || body.trim() ? (
        <>
          {title.trim() ? <p className="type-h4 text-ctx-heading">{title}</p> : null}
          <MarkdownLite source={body} />
        </>
      ) : (
        <p className="type-body-sm text-ctx-muted">{empty}</p>
      )}
    </div>
  );
}
