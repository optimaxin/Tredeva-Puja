"use client";

import { ArrowLeftIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState, type FormEvent } from "react";
import { ErrorNotice, SuccessNotice } from "@/components/account/feedback";
import { useApiAction } from "@/components/pandit/use-api-action";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import {
  adminCatalogApi,
  type AdminPuja,
  type AdminTaxon,
  type PujaStatus,
} from "@/lib/api/admin-catalog";
import { isIdentityApiError } from "@/lib/api/identity";
import {
  emptyPujaForm,
  formToAliases,
  formToModes,
  formToPujaFields,
  hasPujaErrors,
  pujaToForm,
  validatePujaForm,
  type PujaForm,
  type PujaFormErrors,
} from "@/lib/admin/catalog-form";
import {
  AliasEditor,
  FaqEditor,
  ImageField,
  ModesEditor,
  StringListEditor,
} from "./catalog-fields";

const STATUS_VARIANT: Record<PujaStatus, "neutral" | "success" | "warning"> = {
  draft: "neutral",
  published: "success",
  archived: "warning",
};

/** `details.missing[]` of a 409 PUBLISH_REQUIREMENTS_UNMET, as plain strings. */
export function missingFromError(error: unknown): string[] | null {
  if (!isIdentityApiError(error) || error.code !== "PUBLISH_REQUIREMENTS_UNMET")
    return null;
  const missing = (error.details as { missing?: unknown } | undefined)?.missing;
  return Array.isArray(missing)
    ? missing.filter((m): m is string => typeof m === "string")
    : [];
}

/**
 * Create or edit one puja. A new puja is created with its basic fields; the editor then reopens
 * on the saved record (via `onCreated`) so modes, aliases and the image can be added.
 * Saving sends the fields (PATCH), then modes and aliases only if they changed.
 */
export function PujaEditor({
  puja,
  categories,
  deities,
  onBack,
  onCreated,
  onChanged,
}: {
  /** null = a new puja. */
  puja: AdminPuja | null;
  categories: AdminTaxon[];
  deities: AdminTaxon[];
  onBack: () => void;
  onCreated: (created: AdminPuja) => void;
  /** After any successful save or status change (the list is stale now). */
  onChanged?: () => void;
}) {
  const t = useTranslations("admin.catalog");
  const tp = useTranslations("admin.catalog.puja");
  const save = useApiAction();
  const status = useApiAction();
  const [saved, setSaved] = useState<AdminPuja | null>(puja);
  const [form, setForm] = useState<PujaForm>(() =>
    puja ? pujaToForm(puja) : emptyPujaForm(),
  );
  const [errors, setErrors] = useState<PujaFormErrors | null>(null);
  const [slugTaken, setSlugTaken] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [missing, setMissing] = useState<string[] | null>(null);
  const [confirmArchive, setConfirmArchive] = useState(false);

  const set = <K extends keyof PujaForm>(key: K, value: PujaForm[K]) =>
    setForm((f) => ({ ...f, [key]: value }));
  const dirty = saved ? JSON.stringify(form) !== JSON.stringify(pujaToForm(saved)) : true;
  const slugChanged = saved !== null && form.slug.trim() !== saved.slug;

  function adopt(next: AdminPuja) {
    setSaved(next);
    setForm(pujaToForm(next));
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setNotice(null);
    setMissing(null);
    setSlugTaken(false);
    const found = validatePujaForm(form);
    setErrors(found);
    if (hasPujaErrors(found)) return;

    const fields = formToPujaFields(form);
    const r = await save.run(async () => {
      if (!saved) return adminCatalogApi.pujas.create(fields);
      await adminCatalogApi.pujas.update(saved.id, fields);
      const before = pujaToForm(saved);
      if (JSON.stringify(before.modes) !== JSON.stringify(form.modes)) {
        await adminCatalogApi.pujas.setModes(saved.id, formToModes(form));
      }
      if (JSON.stringify(before.aliases) !== JSON.stringify(form.aliases)) {
        await adminCatalogApi.pujas.setAliases(saved.id, formToAliases(form));
      }
      return adminCatalogApi.pujas.get(saved.id);
    });
    if (!r.ok) {
      if (isIdentityApiError(r.error) && r.error.code === "SLUG_TAKEN")
        setSlugTaken(true);
      return;
    }
    onChanged?.();
    if (!saved) {
      onCreated(r.value);
      return;
    }
    adopt(r.value);
    setNotice(tp("saved", { name: r.value.nameEn }));
  }

  async function change(action: "publish" | "unpublish" | "archive") {
    if (!saved) return;
    setNotice(null);
    setMissing(null);
    setConfirmArchive(false);
    const r = await status.run(() => adminCatalogApi.pujas[action](saved.id));
    if (r.ok) {
      adopt(r.value);
      onChanged?.();
      setNotice(tp(`statusDone.${action}`, { name: r.value.nameEn }));
    } else {
      setMissing(missingFromError(r.error));
    }
  }

  const fieldError = (key: "slug" | "nameEn" | "nameHi") => {
    if (key === "slug" && slugTaken) return t("errors.slugTaken");
    const code = errors?.[key];
    return code ? t(`errors.${key}.${code}` as "errors.slug.required") : undefined;
  };

  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-6">
      <div>
        <Button type="button" variant="ghost" size="sm" onClick={onBack}>
          <ArrowLeftIcon aria-hidden="true" className="size-4" />
          {tp("back")}
        </Button>
      </div>
      <header className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="type-h1 text-ctx-heading">
            {saved ? tp("editTitle", { name: saved.nameEn }) : tp("newTitle")}
          </h1>
          {saved ? (
            <Badge variant={STATUS_VARIANT[saved.status]}>
              {t(`status.${saved.status}`)}
            </Badge>
          ) : null}
        </div>
        <p className="max-w-2xl type-lead text-ctx-body">
          {saved ? tp("editLead") : tp("newLead")}
        </p>
      </header>
      <SuccessNotice message={notice} />

      <Card className="flex flex-col gap-5">
        <h2 className="type-h3 text-ctx-heading">{tp("basics")}</h2>
        <Field
          label={t("fields.slug")}
          required
          hint={tp("slugHint")}
          error={fieldError("slug")}
        >
          {(p) => (
            <Input
              {...p}
              value={form.slug}
              autoCapitalize="none"
              onChange={(e) => set("slug", e.target.value)}
            />
          )}
        </Field>
        {slugChanged ? (
          <p
            role="note"
            className="rounded-lg border border-warning/40 bg-warning/10 p-4 type-body-sm text-warning-ink"
          >
            {tp("slugWarning")}
          </p>
        ) : null}
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label={t("fields.nameEn")} required error={fieldError("nameEn")}>
            {(p) => (
              <Input
                {...p}
                value={form.nameEn}
                onChange={(e) => set("nameEn", e.target.value)}
              />
            )}
          </Field>
          <Field label={t("fields.nameHi")} required error={fieldError("nameHi")}>
            {(p) => (
              <Input
                {...p}
                lang="hi"
                value={form.nameHi}
                onChange={(e) => set("nameHi", e.target.value)}
              />
            )}
          </Field>
          <Field label={tp("category")}>
            {(p) => (
              <Select
                {...p}
                value={form.categoryId}
                onChange={(e) => set("categoryId", e.target.value)}
              >
                <option value="">{tp("none")}</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.nameEn}
                    {c.active ? "" : ` (${t("inactive")})`}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label={tp("deity")}>
            {(p) => (
              <Select
                {...p}
                value={form.deityId}
                onChange={(e) => set("deityId", e.target.value)}
              >
                <option value="">{tp("none")}</option>
                {deities.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.nameEn}
                    {d.active ? "" : ` (${t("inactive")})`}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label={tp("shortEn")} hint={tp("shortHint")}>
            {(p) => (
              <Textarea
                {...p}
                className="min-h-24"
                value={form.shortDescriptionEn}
                onChange={(e) => set("shortDescriptionEn", e.target.value)}
              />
            )}
          </Field>
          <Field label={tp("shortHi")} hint={tp("shortHint")}>
            {(p) => (
              <Textarea
                {...p}
                lang="hi"
                className="min-h-24"
                value={form.shortDescriptionHi}
                onChange={(e) => set("shortDescriptionHi", e.target.value)}
              />
            )}
          </Field>
          <Field label={tp("longEn")}>
            {(p) => (
              <Textarea
                {...p}
                value={form.descriptionEn}
                onChange={(e) => set("descriptionEn", e.target.value)}
              />
            )}
          </Field>
          <Field label={tp("longHi")}>
            {(p) => (
              <Textarea
                {...p}
                lang="hi"
                value={form.descriptionHi}
                onChange={(e) => set("descriptionHi", e.target.value)}
              />
            )}
          </Field>
        </div>
      </Card>

      <Card className="flex flex-col gap-5">
        <h2 className="type-h3 text-ctx-heading">{tp("benefits")}</h2>
        <div className="grid gap-5 sm:grid-cols-2">
          <StringListEditor
            legend={tp("benefitsEn")}
            values={form.benefitsEn}
            onChange={(v) => set("benefitsEn", v)}
          />
          <StringListEditor
            legend={tp("benefitsHi")}
            lang="hi"
            values={form.benefitsHi}
            onChange={(v) => set("benefitsHi", v)}
          />
        </div>
      </Card>

      <Card className="flex flex-col gap-5">
        <h2 className="type-h3 text-ctx-heading">{tp("faqs")}</h2>
        <FaqEditor
          faqs={form.faqs}
          badRows={errors?.faqs ?? []}
          onChange={(v) => set("faqs", v)}
        />
      </Card>

      <Card className="flex flex-col gap-5">
        <h2 className="type-h3 text-ctx-heading">{tp("modes")}</h2>
        <p className="type-body-sm text-ctx-muted">{tp("modesLead")}</p>
        <ModesEditor
          modes={form.modes}
          errors={errors?.modes ?? {}}
          onChange={(mode, next) => set("modes", { ...form.modes, [mode]: next })}
        />
      </Card>

      <Card className="flex flex-col gap-5">
        <h2 className="type-h3 text-ctx-heading">{tp("search")}</h2>
        <AliasEditor aliases={form.aliases} onChange={(v) => set("aliases", v)} />
      </Card>

      <Card className="flex flex-col gap-5">
        <h2 className="type-h3 text-ctx-heading">{tp("image")}</h2>
        <ImageField
          imageUrl={saved?.imageUrl ?? null}
          canUpload={saved !== null}
          upload={(file) => adminCatalogApi.pujas.uploadImage(saved!.id, file)}
          onUploaded={(result) => {
            // The image is its own call and is already saved: keep unsaved form edits as they are.
            setSaved((s) => (s ? { ...s, ...result } : s));
            onChanged?.();
            setNotice(tp("imageSaved"));
          }}
        />
      </Card>

      {save.error ? <ErrorNotice>{save.error}</ErrorNotice> : null}
      {errors && hasPujaErrors(errors) ? (
        <p role="alert" className="type-body-sm text-error-ink">
          {t("fixErrors")}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-3">
        <Button type="submit" disabled={save.busy}>
          {save.busy ? t("saving") : saved ? t("save") : tp("create")}
        </Button>
        <Button type="button" variant="ghost" disabled={save.busy} onClick={onBack}>
          {t("cancel")}
        </Button>
      </div>

      {saved ? (
        <Card className="flex flex-col gap-4" data-testid="status-card">
          <h2 className="type-h3 text-ctx-heading">{tp("statusTitle")}</h2>
          <p className="type-body text-ctx-body">{tp(`statusLead.${saved.status}`)}</p>
          {dirty ? (
            <p className="type-body-sm text-ctx-muted">{tp("saveFirst")}</p>
          ) : null}
          {missing ? (
            <PublishChecklist missing={missing} />
          ) : status.error ? (
            <ErrorNotice>{status.error}</ErrorNotice>
          ) : null}
          <div className="flex flex-wrap gap-3">
            {saved.status !== "published" ? (
              <Button
                type="button"
                disabled={status.busy || dirty}
                onClick={() => void change("publish")}
              >
                {tp("publish")}
              </Button>
            ) : (
              <Button
                type="button"
                variant="secondary-light"
                disabled={status.busy || dirty}
                onClick={() => void change("unpublish")}
              >
                {tp("unpublish")}
              </Button>
            )}
            {saved.status !== "archived" ? (
              <Button
                type="button"
                variant="ghost"
                disabled={status.busy}
                onClick={() => setConfirmArchive(true)}
              >
                {tp("archive")}
              </Button>
            ) : null}
          </div>
          {confirmArchive ? (
            <div
              role="alertdialog"
              aria-label={tp("archiveTitle", { name: saved.nameEn })}
              className="flex flex-col gap-3 rounded-lg border border-error/30 bg-error/10 p-4"
            >
              <p className="type-label text-ctx-heading">
                {tp("archiveTitle", { name: saved.nameEn })}
              </p>
              <p className="type-body-sm text-ctx-body">{tp("archiveBody")}</p>
              <div className="flex flex-wrap gap-3">
                <Button
                  type="button"
                  size="sm"
                  disabled={status.busy}
                  onClick={() => void change("archive")}
                >
                  {tp("confirmArchive")}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setConfirmArchive(false)}
                >
                  {t("cancel")}
                </Button>
              </div>
            </div>
          ) : null}
        </Card>
      ) : null}
    </form>
  );
}

/** What is still missing before a puja can be published, one readable line each. */
export function PublishChecklist({ missing }: { missing: string[] }) {
  const t = useTranslations("admin.catalog.puja.missing");
  return (
    <div
      role="alert"
      className="flex flex-col gap-2 rounded-lg border border-error/30 bg-error/10 p-4 type-body-sm text-error-ink"
    >
      <p className="type-label">{t("title")}</p>
      <ul className="list-disc pl-5">
        {missing.length === 0 ? <li>{t("unknown")}</li> : null}
        {missing.map((key) => (
          <li key={key}>
            {t.has(`items.${key}` as "items.nameEn")
              ? t(`items.${key}` as "items.nameEn")
              : key}
          </li>
        ))}
      </ul>
    </div>
  );
}
