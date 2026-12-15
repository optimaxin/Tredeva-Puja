"use client";

import { PlusIcon, Trash2Icon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import {
  ErrorNotice,
  SuccessNotice,
  useIdentityErrorMessage,
} from "@/components/account/feedback";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/field";
import type { AdminLibraryApi } from "@/lib/api/admin-library";
import {
  blankDraft,
  draftsToInput,
  toDrafts,
  validateDrafts,
  type MarkerDraft,
  type MarkerKind,
  type ProblemCode,
} from "@/lib/library/markers-editor";
import { MAX_MARKERS, type AdminVideoDetail } from "@/lib/library/types";

/**
 * Steps and mantras with times, validated client-side the way the server will (no overlap per kind,
 * starts inside the duration, at most 500). Times are typed as m:ss or h:mm:ss. Saving replaces the
 * whole set.
 */
export function LibraryMarkersEditor({
  video,
  api,
  onChange,
}: {
  video: AdminVideoDetail;
  api: Pick<AdminLibraryApi, "saveMarkers">;
  onChange: (next: AdminVideoDetail) => void;
}) {
  const t = useTranslations("adminLibrary.markers");
  const describe = useIdentityErrorMessage();
  const [drafts, setDrafts] = useState<MarkerDraft[]>(() => toDrafts(video.markers));
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const durationMs = video.durationSeconds ? video.durationSeconds * 1000 : null;
  const validation = useMemo(
    () => validateDrafts(drafts, durationMs),
    [drafts, durationMs],
  );
  const byKey = useMemo(() => {
    const m = new Map<string, ProblemCode[]>();
    for (const p of validation.problems) m.set(p.key, [...(m.get(p.key) ?? []), p.code]);
    return m;
  }, [validation]);

  const update = (key: string, patch: Partial<MarkerDraft>) => {
    setDrafts((prev) => prev.map((d) => (d.key === key ? { ...d, ...patch } : d)));
    setDirty(true);
    setSaved(null);
  };
  const add = (kind: MarkerKind) => {
    setDrafts((prev) => [...prev, blankDraft(kind)]);
    setDirty(true);
    setSaved(null);
  };
  const remove = (key: string) => {
    setDrafts((prev) => prev.filter((d) => d.key !== key));
    setDirty(true);
    setSaved(null);
  };

  async function save() {
    if (!validation.ok) return;
    setBusy(true);
    setError(null);
    try {
      const next = await api.saveMarkers(video.id, draftsToInput(drafts));
      onChange(next);
      setDrafts(toDrafts(next.markers));
      setDirty(false);
      setSaved(t("saved"));
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  const section = (kind: MarkerKind) => {
    const rows = drafts.filter((d) => d.kind === kind);
    return (
      <section aria-labelledby={`markers-${kind}`} className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 id={`markers-${kind}`} className="type-label text-ctx-heading">
            {t(kind === "step" ? "stepsTitle" : "mantrasTitle")} ({rows.length})
          </h3>
          <Button variant="secondary-light" size="sm" onClick={() => add(kind)}>
            <PlusIcon aria-hidden="true" className="size-5" />
            {t(kind === "step" ? "addStep" : "addMantra")}
          </Button>
        </div>
        {rows.length === 0 ? (
          <p className="type-body-sm text-ctx-muted">{t("empty")}</p>
        ) : null}
        <ul className="flex flex-col gap-3">
          {rows.map((d, i) => {
            const problems = byKey.get(d.key) ?? [];
            return (
              <li
                key={d.key}
                data-testid={`marker-${kind}-${i}`}
                className="grid gap-3 rounded-lg border border-ctx-line p-3 sm:grid-cols-2"
              >
                <Field label={t("start")} hint={t("timeHint")}>
                  {(p) => (
                    <Input
                      {...p}
                      inputMode="numeric"
                      value={d.start}
                      onChange={(e) => update(d.key, { start: e.target.value })}
                    />
                  )}
                </Field>
                <Field label={kind === "mantra" ? t("end") : t("endOptional")}>
                  {(p) => (
                    <Input
                      {...p}
                      inputMode="numeric"
                      value={d.end}
                      onChange={(e) => update(d.key, { end: e.target.value })}
                    />
                  )}
                </Field>
                {kind === "step" ? (
                  <>
                    <Field label={t("titleHi")}>
                      {(p) => (
                        <Input
                          {...p}
                          lang="hi"
                          value={d.titleHi}
                          onChange={(e) => update(d.key, { titleHi: e.target.value })}
                        />
                      )}
                    </Field>
                    <Field label={t("titleEn")}>
                      {(p) => (
                        <Input
                          {...p}
                          value={d.titleEn}
                          onChange={(e) => update(d.key, { titleEn: e.target.value })}
                        />
                      )}
                    </Field>
                  </>
                ) : (
                  <>
                    <Field label={t("textHi")} className="sm:col-span-2">
                      {(p) => (
                        <Input
                          {...p}
                          lang="hi"
                          value={d.textHi}
                          onChange={(e) => update(d.key, { textHi: e.target.value })}
                        />
                      )}
                    </Field>
                    <Field label={t("transliteration")}>
                      {(p) => (
                        <Input
                          {...p}
                          value={d.transliteration}
                          onChange={(e) =>
                            update(d.key, { transliteration: e.target.value })
                          }
                        />
                      )}
                    </Field>
                    <Field label={t("textEn")}>
                      {(p) => (
                        <Input
                          {...p}
                          value={d.textEn}
                          onChange={(e) => update(d.key, { textEn: e.target.value })}
                        />
                      )}
                    </Field>
                  </>
                )}
                {problems.length > 0 ? (
                  <ul className="sm:col-span-2" role="alert">
                    {problems.map((code) => (
                      <li key={code} className="type-body-sm text-error-ink">
                        {t(`problem.${code}`)}
                      </li>
                    ))}
                  </ul>
                ) : null}
                <div className="sm:col-span-2">
                  <Button variant="ghost" size="sm" onClick={() => remove(d.key)}>
                    <Trash2Icon aria-hidden="true" className="size-5" />
                    {t("remove")}
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      </section>
    );
  };

  return (
    <Card className="flex flex-col gap-5" data-testid="markers-editor">
      <div>
        <h2 className="type-h3 text-ctx-heading">{t("title")}</h2>
        <p className="mt-1 type-body-sm text-ctx-body">
          {t("lead", { max: MAX_MARKERS })}
        </p>
      </div>
      {section("step")}
      {section("mantra")}
      {validation.tooMany ? (
        <ErrorNotice>{t("tooMany", { max: MAX_MARKERS })}</ErrorNotice>
      ) : null}
      {error ? <ErrorNotice>{describe(error)}</ErrorNotice> : null}
      <SuccessNotice message={saved} />
      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant="primary-light"
          size="sm"
          onClick={() => void save()}
          disabled={!dirty || !validation.ok || busy}
          loading={busy}
          loadingLabel={t("saving")}
        >
          {t("save")}
        </Button>
        {!validation.ok ? (
          <p className="type-body-sm text-error-ink">
            {t("fixFirst", { count: validation.problems.length })}
          </p>
        ) : null}
      </div>
    </Card>
  );
}
