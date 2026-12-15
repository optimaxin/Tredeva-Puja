"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { ErrorNotice, useIdentityErrorMessage } from "@/components/account/feedback";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import type { CatalogLookupApi } from "@/lib/api/catalog-lookup";
import { pickText } from "@/lib/library/format";
import {
  DIFFICULTIES,
  VIDEO_ACCESS,
  type AdminVideoFields,
  type Difficulty,
  type VideoAccess,
} from "@/lib/library/types";
import { useLocale } from "next-intl";

export const blankFields: AdminVideoFields = {
  titleEn: "",
  titleHi: "",
  descriptionEn: "",
  descriptionHi: "",
  deityId: null,
  pujaTypeId: null,
  festivalId: null,
  difficulty: "beginner",
  access: "free",
};

interface Option {
  id: string;
  nameEn: string;
  nameHi: string;
}

/** Metadata of a library video (decision 10). Titles and descriptions in both languages. */
export function LibraryMetadataForm({
  initial = blankFields,
  catalog,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  initial?: AdminVideoFields;
  catalog: Pick<CatalogLookupApi, "deities" | "festivals" | "pujas">;
  submitLabel: string;
  onSubmit: (fields: AdminVideoFields) => Promise<void>;
  onCancel?: () => void;
}) {
  const t = useTranslations("adminLibrary.form");
  const td = useTranslations("library.difficulty");
  const locale = useLocale();
  const describe = useIdentityErrorMessage();
  const [d, setD] = useState(initial);
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [deities, setDeities] = useState<Option[]>([]);
  const [pujas, setPujas] = useState<{ id: string; nameEn: string; nameHi: string }[]>(
    [],
  );
  const [festivals, setFestivals] = useState<Option[]>([]);

  useEffect(() => {
    let alive = true;
    void catalog.deities().then(
      (r) => alive && setDeities(r),
      () => undefined,
    );
    void catalog.pujas().then(
      (r) => alive && setPujas(r),
      () => undefined,
    );
    void catalog.festivals().then(
      (r) => alive && setFestivals(r),
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [catalog]);

  const set = (patch: Partial<AdminVideoFields>) => setD((p) => ({ ...p, ...patch }));
  const needTitle = shown && !d.titleEn.trim() && !d.titleHi.trim();
  const opts = (list: Option[]) =>
    list.map((o) => (
      <option key={o.id} value={o.id}>
        {pickText(o.nameEn, o.nameHi, locale)}
      </option>
    ));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setShown(true);
    if (!d.titleEn.trim() && !d.titleHi.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await onSubmit({
        ...d,
        titleEn: d.titleEn.trim(),
        titleHi: d.titleHi.trim(),
        descriptionEn: d.descriptionEn.trim(),
        descriptionHi: d.descriptionHi.trim(),
      });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={submit}
      noValidate
      className="grid gap-4 sm:grid-cols-2"
      data-testid="library-metadata-form"
    >
      <Field label={t("titleEn")} error={needTitle ? t("titleRequired") : undefined}>
        {(p) => (
          <Input
            {...p}
            value={d.titleEn}
            maxLength={200}
            onChange={(e) => set({ titleEn: e.target.value })}
          />
        )}
      </Field>
      <Field label={t("titleHi")}>
        {(p) => (
          <Input
            {...p}
            lang="hi"
            value={d.titleHi}
            maxLength={200}
            onChange={(e) => set({ titleHi: e.target.value })}
          />
        )}
      </Field>
      <Field label={t("descriptionEn")}>
        {(p) => (
          <Textarea
            {...p}
            rows={4}
            value={d.descriptionEn}
            onChange={(e) => set({ descriptionEn: e.target.value })}
          />
        )}
      </Field>
      <Field label={t("descriptionHi")}>
        {(p) => (
          <Textarea
            {...p}
            lang="hi"
            rows={4}
            value={d.descriptionHi}
            onChange={(e) => set({ descriptionHi: e.target.value })}
          />
        )}
      </Field>
      <Field label={t("deity")}>
        {(p) => (
          <Select
            {...p}
            value={d.deityId ?? ""}
            onChange={(e) => set({ deityId: e.target.value || null })}
          >
            <option value="">{t("none")}</option>
            {opts(deities)}
          </Select>
        )}
      </Field>
      <Field label={t("puja")}>
        {(p) => (
          <Select
            {...p}
            value={d.pujaTypeId ?? ""}
            onChange={(e) => set({ pujaTypeId: e.target.value || null })}
          >
            <option value="">{t("none")}</option>
            {opts(pujas)}
          </Select>
        )}
      </Field>
      <Field label={t("festival")}>
        {(p) => (
          <Select
            {...p}
            value={d.festivalId ?? ""}
            onChange={(e) => set({ festivalId: e.target.value || null })}
          >
            <option value="">{t("none")}</option>
            {opts(festivals)}
          </Select>
        )}
      </Field>
      <Field label={t("difficulty")}>
        {(p) => (
          <Select
            {...p}
            value={d.difficulty}
            onChange={(e) => set({ difficulty: e.target.value as Difficulty })}
          >
            {DIFFICULTIES.map((x) => (
              <option key={x} value={x}>
                {td(x)}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <Field label={t("access")}>
        {(p) => (
          <Select
            {...p}
            value={d.access}
            onChange={(e) => set({ access: e.target.value as VideoAccess })}
          >
            {VIDEO_ACCESS.map((x) => (
              <option key={x} value={x}>
                {t(x)}
              </option>
            ))}
          </Select>
        )}
      </Field>
      {error ? (
        <div className="sm:col-span-2">
          <ErrorNotice>{describe(error)}</ErrorNotice>
        </div>
      ) : null}
      <div className="flex flex-col gap-2 sm:col-span-2 sm:flex-row">
        <Button
          type="submit"
          variant="primary-light"
          size="sm"
          loading={busy}
          loadingLabel={t("saving")}
        >
          {submitLabel}
        </Button>
        {onCancel ? (
          <Button
            type="button"
            variant="secondary-light"
            size="sm"
            onClick={onCancel}
            disabled={busy}
          >
            {t("cancel")}
          </Button>
        ) : null}
      </div>
    </form>
  );
}
