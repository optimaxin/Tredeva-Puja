"use client";

import {
  ArrowDownIcon,
  ArrowLeftIcon,
  ArrowUpIcon,
  PencilIcon,
  PlusIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useState, type FormEvent } from "react";
import {
  ErrorNotice,
  ListSkeleton,
  SuccessNotice,
  useIdentityErrorMessage,
} from "@/components/account/feedback";
import { useResource, type ResourceState } from "@/components/account/use-resource";
import { useApiAction } from "@/components/pandit/use-api-action";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import {
  adminCatalogApi,
  type AdminFestival,
  type AdminPujaListItem,
} from "@/lib/api/admin-catalog";
import { isIdentityApiError } from "@/lib/api/identity";
import {
  emptyFestivalForm,
  festivalToForm,
  formToFestivalFields,
  hasErrors,
  moveItem,
  validateFestivalForm,
  type FestivalForm,
  type FestivalFormErrors,
} from "@/lib/admin/catalog-form";
import { ImageField } from "./catalog-fields";

const PICKER_PAGE = 50;
const PICKER_MAX_PAGES = 10;

/** Every puja (any status) for the picker, following the cursor. */
async function loadAllPujas(): Promise<AdminPujaListItem[]> {
  const all: AdminPujaListItem[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < PICKER_MAX_PAGES; page++) {
    const res = await adminCatalogApi.pujas.list({ cursor, limit: PICKER_PAGE });
    all.push(...res.items);
    if (!res.nextCursor) break;
    cursor = res.nextCursor;
  }
  return all;
}

type Mode = { kind: "list" } | { kind: "form"; item: AdminFestival | null };

export interface FestivalResource {
  state: ResourceState<AdminFestival[]>;
  reload: () => void;
  refresh: () => Promise<AdminFestival[]>;
}

function formatDate(value: string, locale: string) {
  const d = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(d.getTime())
    ? value
    : new Intl.DateTimeFormat(locale === "hi" ? "hi-IN" : "en-IN", {
        dateStyle: "medium",
        timeZone: "UTC",
      }).format(d);
}

/** Festival landing pages: dates, copy, image and the pujas shown on the page, in order. */
export function FestivalsTab({ resource }: { resource: FestivalResource }) {
  const t = useTranslations("admin.catalog");
  const tf = useTranslations("admin.catalog.festivals");
  const locale = useLocale();
  const describe = useIdentityErrorMessage();
  const { state, reload, refresh } = resource;
  const [mode, setMode] = useState<Mode>({ kind: "list" });
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const del = useApiAction();

  const reloadQuietly = async () => {
    try {
      await refresh();
    } catch {
      reload();
    }
  };

  async function doDelete(item: AdminFestival) {
    const r = await del.run(() => adminCatalogApi.festivals.remove(item.id));
    if (r.ok) {
      setConfirmDelete(null);
      setNotice(t("deleted", { name: item.nameEn }));
      await reloadQuietly();
    }
  }

  if (mode.kind === "form") {
    return (
      <FestivalEditor
        key={mode.item?.id ?? "new"}
        item={mode.item}
        onBack={() => setMode({ kind: "list" })}
        onChanged={async (saved, created) => {
          setNotice(t(created ? "created" : "saved", { name: saved.nameEn }));
          await reloadQuietly();
          setMode(created ? { kind: "form", item: saved } : { kind: "list" });
        }}
        onImage={() => void reloadQuietly()}
      />
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <p className="max-w-2xl type-body text-ctx-body">{tf("lead")}</p>
        <Button
          onClick={() => {
            setNotice(null);
            setMode({ kind: "form", item: null });
          }}
        >
          <PlusIcon aria-hidden="true" className="size-4" />
          {tf("new")}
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
          <p className="type-body text-ctx-body">{tf("empty")}</p>
        </Card>
      ) : (
        <ul className="flex flex-col gap-3" aria-label={tf("listLabel")}>
          {[...state.data]
            .sort((a, b) => a.startsOn.localeCompare(b.startsOn))
            .map((item) => (
              <li key={item.id}>
                <Card
                  className="flex flex-col gap-3"
                  data-testid={`festival-${item.slug}`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="type-h4 text-ctx-heading">{item.nameEn}</p>
                      <p lang="hi" className="type-body-sm text-ctx-muted">
                        {item.nameHi}
                      </p>
                      <p className="type-body-sm text-ctx-muted">
                        {formatDate(item.startsOn, locale)} –{" "}
                        {formatDate(item.endsOn, locale)}
                        {" · "}
                        {tf("pujaCount", { count: item.pujaIds.length })}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant={item.published ? "success" : "neutral"}>
                        {item.published ? tf("published") : tf("hidden")}
                      </Badge>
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
                      <p className="type-body-sm text-ctx-body">{tf("deleteBody")}</p>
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

function FestivalEditor({
  item,
  onBack,
  onChanged,
  onImage,
}: {
  item: AdminFestival | null;
  onBack: () => void;
  onChanged: (saved: AdminFestival, created: boolean) => void | Promise<void>;
  onImage: () => void;
}) {
  const t = useTranslations("admin.catalog");
  const tf = useTranslations("admin.catalog.festivals");
  const action = useApiAction();
  const loadPujas = useCallback(() => loadAllPujas(), []);
  const pujas = useResource<AdminPujaListItem[]>(loadPujas);
  const [form, setForm] = useState<FestivalForm>(() =>
    item ? festivalToForm(item) : emptyFestivalForm(),
  );
  const [errors, setErrors] = useState<FestivalFormErrors | null>(null);
  const [slugTaken, setSlugTaken] = useState(false);
  const [imageUrl, setImageUrl] = useState(item?.imageUrl ?? null);
  const [toAdd, setToAdd] = useState("");
  const set = <K extends keyof FestivalForm>(key: K, value: FestivalForm[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  const all = pujas.state.status === "ready" ? pujas.state.data : [];
  const byId = new Map(all.map((p) => [p.id, p]));
  const available = all.filter(
    (p) => !form.pujaIds.includes(p.id) && p.status !== "archived",
  );

  async function submit(e: FormEvent) {
    e.preventDefault();
    const found = validateFestivalForm(form);
    setErrors(found);
    setSlugTaken(false);
    if (hasErrors(found)) return;
    const fields = formToFestivalFields(form);
    const r = await action.run(() => {
      if (!item) return adminCatalogApi.festivals.create(fields);
      const { slug: _slug, ...rest } = fields;
      void _slug;
      return adminCatalogApi.festivals.update(item.id, rest);
    });
    if (r.ok) await onChanged(r.value, !item);
    else if (isIdentityApiError(r.error) && r.error.code === "SLUG_TAKEN")
      setSlugTaken(true);
  }

  const fieldError = (key: "slug" | "nameEn" | "nameHi" | "startsOn" | "endsOn") => {
    if (key === "slug" && slugTaken) return t("errors.slugTaken");
    const code = errors?.[key];
    if (!code) return undefined;
    return key === "endsOn" && code === "beforeStart"
      ? tf("errors.beforeStart")
      : t(`errors.${key}.${code}` as "errors.slug.required");
  };

  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-6">
      <div>
        <Button type="button" variant="ghost" size="sm" onClick={onBack}>
          <ArrowLeftIcon aria-hidden="true" className="size-4" />
          {tf("back")}
        </Button>
      </div>
      <h2 className="type-h2 text-ctx-heading">
        {item ? tf("editTitle", { name: item.nameEn }) : tf("newTitle")}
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
          <Field label={tf("startsOn")} required error={fieldError("startsOn")}>
            {(p) => (
              <Input
                {...p}
                type="date"
                value={form.startsOn}
                onChange={(e) => set("startsOn", e.target.value)}
              />
            )}
          </Field>
          <Field label={tf("endsOn")} required error={fieldError("endsOn")}>
            {(p) => (
              <Input
                {...p}
                type="date"
                value={form.endsOn}
                onChange={(e) => set("endsOn", e.target.value)}
              />
            )}
          </Field>
        </div>
        <label className="flex min-h-11 items-center gap-3 type-body text-ctx-heading">
          <input
            type="checkbox"
            className="size-5 accent-[var(--color-gold)]"
            checked={form.published}
            onChange={(e) => set("published", e.target.checked)}
          />
          {tf("publishedLabel")}
        </label>
      </Card>

      <Card className="flex flex-col gap-4">
        <h3 className="type-h3 text-ctx-heading">{tf("pujas")}</h3>
        <p className="type-body-sm text-ctx-muted">{tf("pujasHint")}</p>
        {pujas.state.status === "loading" ? (
          <ListSkeleton rows={2} label={t("loading")} />
        ) : pujas.state.status === "error" ? (
          <ErrorNotice onRetry={pujas.reload} retryLabel={t("retry")}>
            {tf("pujasError")}
          </ErrorNotice>
        ) : (
          <>
            {form.pujaIds.length === 0 ? (
              <p className="type-body-sm text-ctx-muted">{tf("noPujas")}</p>
            ) : (
              <ol className="flex flex-col gap-2" aria-label={tf("linkedLabel")}>
                {form.pujaIds.map((id, i) => {
                  const name = byId.get(id)?.nameEn ?? id;
                  return (
                    <li
                      key={id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-ctx-line px-4 py-2"
                    >
                      <span className="type-body text-ctx-heading">
                        {i + 1}. {name}
                      </span>
                      <span className="flex gap-1">
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={i === 0}
                          onClick={() => set("pujaIds", moveItem(form.pujaIds, i, -1))}
                        >
                          <ArrowUpIcon aria-hidden="true" className="size-4" />
                          <span className="sr-only">{tf("moveUp", { name })}</span>
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={i === form.pujaIds.length - 1}
                          onClick={() => set("pujaIds", moveItem(form.pujaIds, i, 1))}
                        >
                          <ArrowDownIcon aria-hidden="true" className="size-4" />
                          <span className="sr-only">{tf("moveDown", { name })}</span>
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            set(
                              "pujaIds",
                              form.pujaIds.filter((x) => x !== id),
                            )
                          }
                        >
                          <XIcon aria-hidden="true" className="size-4" />
                          <span className="sr-only">{tf("removePuja", { name })}</span>
                        </Button>
                      </span>
                    </li>
                  );
                })}
              </ol>
            )}
            <div className="flex flex-wrap items-end gap-3">
              <Field label={tf("addPuja")} className="min-w-56">
                {(p) => (
                  <Select {...p} value={toAdd} onChange={(e) => setToAdd(e.target.value)}>
                    <option value="">{tf("choosePuja")}</option>
                    {available.map((p2) => (
                      <option key={p2.id} value={p2.id}>
                        {p2.nameEn}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <Button
                type="button"
                variant="secondary-light"
                className="min-h-14"
                disabled={!toAdd}
                onClick={() => {
                  set("pujaIds", [...form.pujaIds, toAdd]);
                  setToAdd("");
                }}
              >
                {tf("add")}
              </Button>
            </div>
          </>
        )}
      </Card>

      <Card className="flex flex-col gap-4">
        <ImageField
          imageUrl={imageUrl}
          canUpload={item !== null}
          upload={(file) => adminCatalogApi.festivals.uploadImage(item!.id, file)}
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
