"use client";

import { FileCheck2Icon, Trash2Icon, UploadIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useRef, useState } from "react";
import { ErrorNotice } from "@/components/account/feedback";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { panditApi, type DocumentSummary } from "@/lib/api/pandit";
import { checkFile } from "@/lib/pandit/application";
import {
  ACCEPTED_MIME_TYPES,
  MAX_MULTI_DOCUMENTS,
  SINGLE_DOCUMENT_KINDS,
  type DocumentKind,
} from "@/lib/pandit-constants";
import { formatBytes } from "./format";
import { useApiAction } from "./use-api-action";

const REVIEW_VARIANT = {
  uploaded: "neutral",
  accepted: "success",
  rejected: "error",
} as const;

export interface DocumentUploaderProps {
  kind: DocumentKind;
  /** Every document on the application; the component shows only its own kind. */
  documents: DocumentSummary[];
  /** The application can no longer be edited. */
  disabled?: boolean;
  /** Shows a "Required" marker (asterisk + text) next to the title. */
  required?: boolean;
  onUploaded: (doc: DocumentSummary) => void;
  onDeleted: (documentId: string) => void;
  /**
   * Where the files go. Defaults to the signed-in pandit's application; the public hiring form
   * passes its own (token-authenticated) functions.
   */
  upload?: (kind: DocumentKind, file: File) => Promise<DocumentSummary>;
  remove?: (documentId: string) => Promise<void>;
}

/** Upload, replace and remove one kind of KYC document. Files go through the API (never public). */
export function DocumentUploader({
  kind,
  documents,
  disabled,
  required,
  onUploaded,
  onDeleted,
  upload = (k, file) => panditApi.uploadDocument(k, file),
  remove = (id) => panditApi.deleteDocument(id),
}: DocumentUploaderProps) {
  const t = useTranslations("pandit.documents");
  const inputId = useId();
  const input = useRef<HTMLInputElement>(null);
  const { busy, error, setError, run } = useApiAction();
  const [fileProblem, setFileProblem] = useState<string | null>(null);

  const mine = documents.filter((d) => d.kind === kind);
  const single = (SINGLE_DOCUMENT_KINDS as readonly string[]).includes(kind);
  const canAdd = single ? true : mine.length < MAX_MULTI_DOCUMENTS;

  async function onPick(file: File | undefined) {
    setFileProblem(null);
    setError(null);
    if (!file) return;
    const problem = checkFile(file);
    if (problem) {
      setFileProblem(t(`problem.${problem}`));
      return;
    }
    const result = await run(() => upload(kind, file));
    if (result.ok) onUploaded(result.value);
    if (input.current) input.current.value = "";
  }

  return (
    <div
      className="flex flex-col gap-3 rounded-lg border border-ctx-line p-4"
      data-testid={`doc-${kind}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="type-label text-ctx-heading">
          {t(`kind.${kind}`)}
          {required ? (
            <>
              <span aria-hidden="true" className="ml-1 text-ctx-eyebrow">
                *
              </span>
              <span className="ml-2 type-body-sm text-ctx-muted">
                {t("requiredMark")}
              </span>
            </>
          ) : null}
        </p>
        {single && mine[0] ? (
          <Badge variant={REVIEW_VARIANT[mine[0].review]}>
            {t(`review.${mine[0].review}`)}
          </Badge>
        ) : null}
      </div>

      {mine.length > 0 ? (
        <ul className="flex flex-col gap-2">
          {mine.map((doc) => (
            <li
              key={doc.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-cream p-3"
            >
              <span className="flex items-center gap-2 type-body-sm text-ctx-body">
                <FileCheck2Icon aria-hidden="true" className="size-4 text-success" />
                {t("fileMeta", {
                  type: doc.mimeType === "application/pdf" ? "PDF" : "Image",
                  size: formatBytes(doc.sizeBytes),
                })}
              </span>
              <span className="flex items-center gap-2">
                {!single ? (
                  <Badge variant={REVIEW_VARIANT[doc.review]}>
                    {t(`review.${doc.review}`)}
                  </Badge>
                ) : null}
                {!disabled ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={busy}
                    aria-label={t("remove", { kind: t(`kind.${kind}`) })}
                    onClick={async () => {
                      const result = await run(() => remove(doc.id));
                      if (result.ok) onDeleted(doc.id);
                    }}
                  >
                    <Trash2Icon aria-hidden="true" className="size-4" />
                  </Button>
                ) : null}
              </span>
              {doc.review === "rejected" && doc.reviewNote ? (
                <p className="w-full type-body-sm text-error-ink">
                  {t("rejectedNote", { note: doc.reviewNote })}
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="type-body-sm text-ctx-muted">{t("none")}</p>
      )}

      {!disabled && canAdd ? (
        <div>
          <input
            ref={input}
            id={inputId}
            type="file"
            className="sr-only"
            accept={ACCEPTED_MIME_TYPES.join(",")}
            disabled={busy}
            onChange={(e) => void onPick(e.target.files?.[0])}
          />
          <Button
            variant="secondary-light"
            size="sm"
            disabled={busy}
            onClick={() => input.current?.click()}
          >
            <UploadIcon aria-hidden="true" className="size-4" />
            {busy
              ? t("uploading")
              : single && mine.length > 0
                ? t("replace")
                : t("upload")}
          </Button>
          <p className="mt-2 type-body-sm text-ctx-muted">{t("hint")}</p>
        </div>
      ) : null}

      <div aria-live="polite">
        {fileProblem ? <ErrorNotice>{fileProblem}</ErrorNotice> : null}
        {error ? <ErrorNotice>{error}</ErrorNotice> : null}
      </div>
    </div>
  );
}
