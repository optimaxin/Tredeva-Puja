"use client";

import { RefreshCwIcon, UploadIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { ErrorNotice, useIdentityErrorMessage } from "@/components/account/feedback";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import type { AdminLibraryApi } from "@/lib/api/admin-library";
import {
  DEFAULT_MAX_SOURCE_BYTES,
  UploadError,
  formatBytes,
  uploadWithProgress,
  validateSource,
  type UploadHandle,
  type XhrLike,
} from "@/lib/library/upload";
import { SOURCE_TYPES, type AdminVideoDetail } from "@/lib/library/types";
import { STATUS_VARIANT } from "./library-admin";

/** How often a processing video is re-read for its transcode state. */
export const TRANSCODE_POLL_MS = 5000;

type Api = Pick<
  AdminLibraryApi,
  "get" | "uploadUrl" | "confirmUpload" | "retryTranscode"
>;

type Stage =
  | { step: "idle" }
  | { step: "presigning" }
  | { step: "uploading"; fraction: number; name: string }
  | { step: "confirming" }
  | { step: "problem"; code: "type" | "empty" | "too-large" }
  | { step: "failed"; error: unknown; uploadStatus?: number };

/**
 * Source video: pick a file, get a presigned PUT, upload straight to R2 with a progress bar, then
 * confirm (the API HEADs the object and queues the transcode). While the video is uploading or
 * processing the transcode state is polled; a failed one can be retried.
 */
export function LibrarySourceUpload({
  video,
  api,
  onChange,
  createXhr,
  pollMs = TRANSCODE_POLL_MS,
}: {
  video: AdminVideoDetail;
  api: Api;
  onChange: (next: AdminVideoDetail) => void;
  createXhr?: () => XhrLike;
  pollMs?: number;
}) {
  const t = useTranslations("adminLibrary.upload");
  const ts = useTranslations("adminLibrary.status");
  const describe = useIdentityErrorMessage();
  const [stage, setStage] = useState<Stage>({ step: "idle" });
  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState<unknown>(null);
  const handle = useRef<UploadHandle | null>(null);
  const fileInput = useRef<HTMLInputElement | null>(null);

  // Poll while the transcode is in flight (the state moves in a worker, not in this tab).
  const polling = video.status === "processing" || video.status === "uploading";
  useEffect(() => {
    if (!polling || stage.step === "uploading" || stage.step === "presigning") return;
    const id = setInterval(() => {
      api.get(video.id).then(onChange, () => undefined);
    }, pollMs);
    return () => clearInterval(id);
  }, [polling, stage.step, api, video.id, onChange, pollMs]);

  useEffect(() => () => handle.current?.abort(), []);

  async function start(file: File) {
    const problem = validateSource(file, DEFAULT_MAX_SOURCE_BYTES);
    if (problem) return setStage({ step: "problem", code: problem });
    setStage({ step: "presigning" });
    try {
      const target = await api.uploadUrl(video.id, {
        contentType: file.type,
        sizeBytes: file.size,
      });
      if (target.maxBytes && file.size > target.maxBytes)
        return setStage({ step: "problem", code: "too-large" });
      setStage({ step: "uploading", fraction: 0, name: file.name });
      handle.current = uploadWithProgress({
        url: target.url,
        file,
        headers: target.headers,
        createXhr,
        onProgress: (fraction) =>
          setStage((s) => (s.step === "uploading" ? { ...s, fraction } : s)),
      });
      await handle.current.done;
      handle.current = null;
      setStage({ step: "confirming" });
      onChange(await api.confirmUpload(video.id));
      setStage({ step: "idle" });
    } catch (error) {
      handle.current = null;
      setStage({
        step: "failed",
        error,
        uploadStatus: error instanceof UploadError ? error.status : undefined,
      });
    }
  }

  async function retry() {
    setRetrying(true);
    setRetryError(null);
    try {
      onChange(await api.retryTranscode(video.id));
    } catch (e) {
      setRetryError(e);
    } finally {
      setRetrying(false);
    }
  }

  const busy =
    stage.step === "presigning" ||
    stage.step === "uploading" ||
    stage.step === "confirming";
  const tc = video.transcode;
  const fraction = stage.step === "uploading" ? stage.fraction : 0;

  return (
    <Card className="flex flex-col gap-4" data-testid="source-upload">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="type-h3 text-ctx-heading">{t("title")}</h2>
        <Badge variant={STATUS_VARIANT[video.status]}>{ts(video.status)}</Badge>
      </div>
      <p className="type-body-sm text-ctx-body">{t("lead")}</p>

      <div className="flex flex-col gap-2">
        <input
          ref={fileInput}
          type="file"
          accept={SOURCE_TYPES.join(",")}
          className="sr-only"
          aria-label={t("choose")}
          data-testid="source-input"
          disabled={busy}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void start(f);
            e.target.value = "";
          }}
        />
        <Button
          variant="primary-light"
          size="sm"
          className="self-start"
          disabled={busy}
          onClick={() => fileInput.current?.click()}
        >
          <UploadIcon aria-hidden="true" className="size-5" />
          {video.status === "draft" ? t("choose") : t("replace")}
        </Button>
        <p className="type-body-sm text-ctx-muted">{t("types")}</p>
      </div>

      <div role="status" aria-live="polite" className="flex flex-col gap-2">
        {stage.step === "presigning" ? (
          <p className="type-body-sm">{t("presigning")}</p>
        ) : null}
        {stage.step === "uploading" ? (
          <div className="flex flex-col gap-1">
            <p className="type-body-sm [overflow-wrap:anywhere] text-ctx-body">
              {t("uploading", { name: stage.name, percent: Math.round(fraction * 100) })}
            </p>
            <progress
              value={fraction}
              max={1}
              aria-label={t("progress")}
              className="h-3 w-full accent-gold"
            />
            <Button
              variant="ghost"
              size="sm"
              className="self-start"
              onClick={() => {
                handle.current?.abort();
              }}
            >
              {t("cancel")}
            </Button>
          </div>
        ) : null}
        {stage.step === "confirming" ? (
          <p className="type-body-sm">{t("confirming")}</p>
        ) : null}
      </div>
      {stage.step === "problem" ? (
        <ErrorNotice>
          {t(`problem.${stage.code}`, { max: formatBytes(DEFAULT_MAX_SOURCE_BYTES) })}
        </ErrorNotice>
      ) : null}
      {stage.step === "failed" ? (
        <ErrorNotice>
          {stage.uploadStatus !== undefined
            ? stage.uploadStatus === 0
              ? t("failedNetwork")
              : t("failedStatus", { status: stage.uploadStatus })
            : describe(stage.error)}
        </ErrorNotice>
      ) : null}

      {tc ? (
        <div
          className="flex flex-col gap-2 rounded-lg border border-ctx-line p-3"
          data-testid="transcode"
        >
          <p className="type-label text-ctx-heading">
            {t("transcode.title")}: {t(`transcode.${tc.state}`)}
          </p>
          <p className="type-body-sm text-ctx-muted">
            {t("transcode.attempts", { count: tc.attempts })}
          </p>
          {tc.lastError ? (
            <p className="type-body-sm [overflow-wrap:anywhere] text-error-ink">
              {tc.lastError}
            </p>
          ) : null}
          {video.renditions.length > 0 ? (
            <p className="type-body-sm text-ctx-body">
              {t("renditions", {
                list: video.renditions.map((r) => `${r.height}p`).join(", "),
              })}
            </p>
          ) : null}
          {tc.state === "failed" || video.status === "failed" ? (
            <>
              {retryError ? <ErrorNotice>{describe(retryError)}</ErrorNotice> : null}
              <Button
                variant="secondary-light"
                size="sm"
                className="self-start"
                onClick={() => void retry()}
                loading={retrying}
                loadingLabel={t("retrying")}
              >
                <RefreshCwIcon aria-hidden="true" className="size-5" />
                {t("retry")}
              </Button>
            </>
          ) : null}
        </div>
      ) : null}
    </Card>
  );
}
