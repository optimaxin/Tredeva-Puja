"use client";

import { EyeIcon, EyeOffIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useCallback, useState } from "react";
import {
  ErrorNotice,
  ListSkeleton,
  SuccessNotice,
  useIdentityErrorMessage,
} from "@/components/account/feedback";
import { useResource } from "@/components/account/use-resource";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Link } from "@/i18n/navigation";
import { adminLibraryApi, type AdminLibraryApi } from "@/lib/api/admin-library";
import { catalogLookupApi, type CatalogLookupApi } from "@/lib/api/catalog-lookup";
import { isIdentityApiError } from "@/lib/api/identity";
import type { AdminVideoDetail, AdminVideoFields } from "@/lib/library/types";
import type { XhrLike } from "@/lib/library/upload";
import { STATUS_VARIANT } from "./library-admin";
import { LibraryMarkersEditor } from "./library-markers-editor";
import { LibraryMetadataForm } from "./library-metadata-form";
import { LibraryPoster } from "./library-poster";
import { LibrarySourceUpload } from "./library-source-upload";

type Api = Pick<
  AdminLibraryApi,
  | "get"
  | "update"
  | "uploadUrl"
  | "confirmUpload"
  | "retryTranscode"
  | "saveMarkers"
  | "uploadPoster"
  | "publish"
  | "unpublish"
>;

const toFields = (v: AdminVideoDetail): AdminVideoFields => ({
  titleEn: v.titleEn,
  titleHi: v.titleHi,
  descriptionEn: v.descriptionEn,
  descriptionHi: v.descriptionHi,
  deityId: v.deityId,
  pujaTypeId: v.pujaTypeId,
  festivalId: v.festivalId,
  difficulty: v.difficulty,
  access: v.access,
});

/** /admin/library/[id]: metadata, source upload and transcode, poster, markers, publish. */
export function LibraryEditor({
  id,
  api = adminLibraryApi,
  catalog = catalogLookupApi,
  pollMs,
  createXhr,
}: {
  id: string;
  api?: Api;
  catalog?: Pick<CatalogLookupApi, "deities" | "festivals" | "pujas">;
  pollMs?: number;
  /** Injectable for tests (the direct-to-R2 upload uses XMLHttpRequest for progress). */
  createXhr?: () => XhrLike;
}) {
  const t = useTranslations("adminLibrary.editor");
  const ts = useTranslations("adminLibrary.status");
  const describe = useIdentityErrorMessage();
  const load = useCallback(() => api.get(id), [api, id]);
  const { state, reload } = useResource<AdminVideoDetail>(load);
  const [override, setOverride] = useState<AdminVideoDetail | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  if (state.status === "loading") return <ListSkeleton rows={3} label={t("loading")} />;
  if (state.status === "error")
    return (
      <ErrorNotice onRetry={reload} retryLabel={t("retry")}>
        {t("loadError")} {describe(state.error)}
      </ErrorNotice>
    );
  const video = override && override.id === state.data.id ? override : state.data;
  const apply = (next: AdminVideoDetail) => setOverride(next);

  return (
    <div className="flex flex-col gap-6">
      <Link
        href="/admin/library"
        className="inline-flex min-h-11 items-center type-body-sm text-ctx-muted hover:text-ctx-heading"
      >
        ← {t("back")}
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h1 className="min-w-0 type-h2 [overflow-wrap:anywhere] text-ctx-heading">
          {video.titleEn || video.titleHi || t("untitled")}
        </h1>
        <Badge variant={STATUS_VARIANT[video.status]}>{ts(video.status)}</Badge>
      </div>
      <SuccessNotice message={notice} />

      <Card className="flex flex-col gap-4">
        <h2 className="type-h3 text-ctx-heading">{t("metadata")}</h2>
        <LibraryMetadataForm
          initial={toFields(video)}
          catalog={catalog}
          submitLabel={t("save")}
          onSubmit={async (fields) => {
            apply(await api.update(video.id, fields));
            setNotice(t("saved"));
          }}
        />
      </Card>

      <LibrarySourceUpload
        video={video}
        api={api}
        onChange={apply}
        pollMs={pollMs}
        createXhr={createXhr}
      />
      <LibraryPoster video={video} api={api} onChange={apply} />
      <LibraryMarkersEditor video={video} api={api} onChange={apply} />
      <PublishCard video={video} api={api} onChange={apply} />
    </div>
  );
}

function PublishCard({
  video,
  api,
  onChange,
}: {
  video: AdminVideoDetail;
  api: Pick<AdminLibraryApi, "publish" | "unpublish">;
  onChange: (v: AdminVideoDetail) => void;
}) {
  const t = useTranslations("adminLibrary.publish");
  const describe = useIdentityErrorMessage();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const published = video.status === "published";
  const canTry = video.status === "ready" || published;

  async function run() {
    setBusy(true);
    setError(null);
    try {
      onChange(await (published ? api.unpublish(video.id) : api.publish(video.id)));
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  const missing =
    isIdentityApiError(error) && error.code === "PUBLISH_REQUIREMENTS_UNMET"
      ? ((error.details as { missing?: string[] } | undefined)?.missing ?? [])
      : null;

  return (
    <Card className="flex flex-col gap-3" data-testid="publish-card">
      <h2 className="type-h3 text-ctx-heading">{t("title")}</h2>
      <p className="type-body-sm text-ctx-body">
        {t(published ? "publishedBody" : "body")}
      </p>
      {!canTry ? <p className="type-body-sm text-ctx-muted">{t("notReady")}</p> : null}
      {missing ? (
        <div
          role="alert"
          className="rounded-lg border border-error/30 bg-error/10 p-4 type-body-sm text-error-ink"
          data-testid="missing"
        >
          <p>{t("missingTitle")}</p>
          <ul className="mt-2 list-disc pl-5">
            {missing.map((m) => (
              <li key={m}>
                {t.has(`missing.${m}` as "missing.poster")
                  ? t(`missing.${m}` as "missing.poster")
                  : m}
              </li>
            ))}
          </ul>
        </div>
      ) : error ? (
        <ErrorNotice>{describe(error)}</ErrorNotice>
      ) : null}
      <Button
        variant={published ? "secondary-light" : "primary-light"}
        size="sm"
        className="self-start"
        disabled={!canTry}
        loading={busy}
        loadingLabel={t("working")}
        onClick={() => void run()}
      >
        {published ? (
          <EyeOffIcon aria-hidden="true" className="size-5" />
        ) : (
          <EyeIcon aria-hidden="true" className="size-5" />
        )}
        {published ? t("unpublish") : t("publish")}
      </Button>
    </Card>
  );
}
