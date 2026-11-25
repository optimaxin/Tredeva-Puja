"use client";

import { ArrowLeftIcon, PencilIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState, type FormEvent } from "react";
import {
  ErrorNotice,
  ListSkeleton,
  SuccessNotice,
  useIdentityErrorMessage,
} from "@/components/account/feedback";
import type { ResourceState } from "@/components/account/use-resource";
import { useApiAction } from "@/components/pandit/use-api-action";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input, Textarea } from "@/components/ui/field";
import {
  adminCatalogApi,
  type AdminTaxon,
  type TaxonKind,
} from "@/lib/api/admin-catalog";
import { isIdentityApiError } from "@/lib/api/identity";
import {
  emptyTaxonForm,
  formToTaxonFields,
  hasErrors,
  taxonToForm,
  validateTaxonForm,
  type TaxonForm,
  type TaxonFormErrors,
} from "@/lib/admin/catalog-form";
import { ImageField } from "./catalog-fields";

export interface TaxonResource {
  state: ResourceState<AdminTaxon[]>;
  reload: () => void;
  refresh: () => Promise<AdminTaxon[]>;
}

type Mode = { kind: "list" } | { kind: "form"; item: AdminTaxon | null };

/** Categories and deities: the same list + form, differing only in the API path and the words. */
export function TaxonTab({
  kind,
  resource,
}: {
  kind: TaxonKind;
  resource: TaxonResource;
}) {
  const t = useTranslations("admin.catalog");
  const tt = useTranslations(`admin.catalog.${kind}`);
  const describe = useIdentityErrorMessage();
  const api = adminCatalogApi[kind];
  const { state, reload, refresh } = resource;
  const [mode, setMode] = useState<Mode>({ kind: "list" });
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const del = useApiAction();

  const reloadQuietly = async () => {
    try {
      return await refresh();
    } catch {
      reload();
      return null;
    }
  };

  async function doDelete(item: AdminTaxon) {
    const r = await del.run(() => api.remove(item.id));
    if (r.ok) {
      setConfirmDelete(null);
      setNotice(t("deleted", { name: item.nameEn }));
      await reloadQuietly();
    }
  }

  if (mode.kind === "form") {
    const nextPosition =
      state.status === "ready"
        ? state.data.reduce((m, x) => Math.max(m, x.position), 0) + 1
        : 1;
    return (
      <TaxonEditor
        key={mode.item?.id ?? "new"}
        kind={kind}
        item={mode.item}
        defaultPosition={nextPosition}
        onBack={() => setMode({ kind: "list" })}
        onChanged={async (saved, created) => {
          setNotice(t(created ? "created" : "saved", { name: saved.nameEn }));
          await reloadQuietly();
          // After creating, stay on the saved item so its image can be added.
          setMode(created ? { kind: "form", item: saved } : { kind: "list" });
        }}
        onImage={() => void reloadQuietly()}
      />
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <p className="max-w-2xl type-body text-ctx-body">{tt("lead")}</p>
        <Button
          onClick={() => {
            setNotice(null);
            setMode({ kind: "form", item: null });
          }}
        >
          <PlusIcon aria-hidden="true" className="size-4" />
          {tt("new")}
        </Button>
      </div>
      <SuccessNotice message={notice} />
      {state.status === "loading" ? (
        <ListSkeleton rows={3} label={t("loading")} />
      ) : state.status === "error" ? (
        <ErrorNotice onRetry={reload} retryLabel={t("retry")}>
          {describe(state.error)}
        </ErrorNotice>
      ) : state.data.length === 0 ? (
        <Card>
          <p className="type-body text-ctx-body">{tt("empty")}</p>
        </Card>
      ) : (
        <ul className="flex flex-col gap-3" aria-label={tt("listLabel")}>
          {[...state.data]
            .sort((a, b) => a.position - b.position || a.slug.localeCompare(b.slug))
            .map((item) => (
              <li key={item.id}>
                <Card
                  className="flex flex-col gap-3"
                  data-testid={`${kind}-${item.slug}`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="type-h4 text-ctx-heading">{item.nameEn}</p>
                      <p lang="hi" className="type-body-sm text-ctx-muted">
                        {item.nameHi}
                      </p>
                      <p className="type-body-sm text-ctx-muted">
                        {item.slug} · {t("positionLabel", { n: item.position })}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {!item.active ? (
                        <Badge variant="warning">{t("inactive")}</Badge>
                      ) : null}
                      <Button
                        size="sm"
                        variant="secondary-light"
                        onClick={() => {
                          setNotice(null);
                          setMode({ kind: "form", item });
                        }}
                      >
                        <PencilIcon aria-hidden="true" className="size-4" />
                        <span>
                          {t("edit")}

                          <span className="sr-only"> {item.nameEn}</span>
                        </span>
                      </Button>
                      {item.active ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            del.setError(null);
                            setConfirmDelete(item.id);
                          }}
                        >
                          <Trash2Icon aria-hidden="true" className="size-4" />
                          <span>
                            {t("delete")}

                            <span className="sr-only"> {item.nameEn}</span>
                          </span>
                        </Button>
                      ) : null}
                    </div>
                  </div>
                  {confirmDelete === item.id ? (
                    <div
                      role="alertdialog"
                      aria-label={t("deleteTitle", { name: item.nameEn })}
                      className="flex flex-col gap-3 rounded-lg border border-error/30 bg-error/10 p-4"
                    >
                      <p className="type-label text-ctx-heading">
                        {t("deleteTitle", { name: item.nameEn })}
                      </p>
                      <p className="type-body-sm text-ctx-body">{tt("deleteBody")}</p>
                      {del.error ? <ErrorNotice>{del.error}</ErrorNotice> : null}
                      <div className="flex flex-wrap gap-3">
                        <Button
                          size="sm"
                          disabled={del.busy}
                          onClick={() => void doDelete(item)}
                        >
                          {del.busy ? t("deleting") : t("confirmDelete")}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={del.busy}
                          onClick={() => setConfirmDelete(null)}
                        >
                          {t("cancel")}
                        </Button>
                      </div>
                    </div>
                  ) : null}
                </Card>
              </li>
            ))}
        </ul>
      )}
    </div>
  );
}

function TaxonEditor({
  kind,
  item,
  defaultPosition,
  onBack,
  onChanged,
  onImage,
}: {
  kind: TaxonKind;
  item: AdminTaxon | null;
  defaultPosition: number;
  onBack: () => void;
  onChanged: (saved: AdminTaxon, created: boolean) => void | Promise<void>;
  onImage: () => void;
}) {
  const t = useTranslations("admin.catalog");
  const tt = useTranslations(`admin.catalog.${kind}`);
  const api = adminCatalogApi[kind];
  const action = useApiAction();
  const [form, setForm] = useState<TaxonForm>(() =>
    item ? taxonToForm(item) : emptyTaxonForm(defaultPosition),
  );
  const [errors, setErrors] = useState<TaxonFormErrors | null>(null);
  const [slugTaken, setSlugTaken] = useState(false);
  const [imageUrl, setImageUrl] = useState(item?.imageUrl ?? null);
  const set = <K extends keyof TaxonForm>(key: K, value: TaxonForm[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    const found = validateTaxonForm(form);
    setErrors(found);
    setSlugTaken(false);
    if (hasErrors(found)) return;
    const fields = formToTaxonFields(form);
    const r = await action.run(() => {
      if (!item) return api.create(fields);
      // The slug is the public address: it is not edited here.
      const { slug: _slug, ...rest } = fields;
      void _slug;
      return api.update(item.id, rest);
    });
    if (r.ok) await onChanged(r.value, !item);
    else if (isIdentityApiError(r.error) && r.error.code === "SLUG_TAKEN")
      setSlugTaken(true);
  }

  const fieldError = (key: "slug" | "nameEn" | "nameHi" | "position") => {
    if (key === "slug" && slugTaken) return t("errors.slugTaken");
    const code = errors?.[key];
    return code ? t(`errors.${key}.${code}` as "errors.slug.required") : undefined;
  };

  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-6">
      <div>
        <Button type="button" variant="ghost" size="sm" onClick={onBack}>
          <ArrowLeftIcon aria-hidden="true" className="size-4" />
          {tt("back")}
        </Button>
      </div>
      <h2 className="type-h2 text-ctx-heading">
        {item ? tt("editTitle", { name: item.nameEn }) : tt("newTitle")}
      </h2>
      <Card className="flex flex-col gap-5">
        <Field
          label={t("fields.slug")}
          required
          hint={item ? t("fields.slugLocked") : t("fields.slugHint")}
          error={fieldError("slug")}
        >
          {(p) => (
            <Input
              {...p}
              value={form.slug}
              readOnly={item !== null}
              autoCapitalize="none"
              onChange={(e) => set("slug", e.target.value)}
            />
          )}
        </Field>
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
          <Field label={t("fields.descriptionEn")}>
            {(p) => (
              <Textarea
                {...p}
                value={form.descriptionEn}
                onChange={(e) => set("descriptionEn", e.target.value)}
              />
            )}
          </Field>
          <Field label={t("fields.descriptionHi")}>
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
        <Field
          label={t("fields.position")}
          hint={t("fields.positionHint")}
          error={fieldError("position")}
        >
          {(p) => (
            <Input
              {...p}
              inputMode="numeric"
              value={form.position}
              onChange={(e) => set("position", e.target.value)}
            />
          )}
        </Field>
      </Card>
      <Card className="flex flex-col gap-4">
        <ImageField
          imageUrl={imageUrl}
          canUpload={item !== null}
          upload={(file) => api.uploadImage(item!.id, file)}
          onUploaded={(result) => {
            setImageUrl(result.imageUrl);
            onImage();
          }}
        />
      </Card>
      {action.error ? <ErrorNotice>{action.error}</ErrorNotice> : null}
      {errors && hasErrors(errors) ? (
        <p role="alert" className="type-body-sm text-error-ink">
          {t("fixErrors")}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-3">
        <Button type="submit" disabled={action.busy}>
          {action.busy ? t("saving") : t("save")}
        </Button>
        <Button type="button" variant="ghost" disabled={action.busy} onClick={onBack}>
          {t("cancel")}
        </Button>
      </div>
    </form>
  );
}
