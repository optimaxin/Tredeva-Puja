"use client";

import { ExternalLinkIcon } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { ErrorNotice } from "@/components/account/feedback";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { adminPanditsApi } from "@/lib/api/admin-pandits";
import type { DocumentReview } from "@/lib/api/pandit";
import type { DocumentSummary } from "@/lib/api/pandit";
import { formatBytes, formatDateTime } from "@/components/pandit/format";
import { useApiAction } from "@/components/pandit/use-api-action";

const REVIEW_VARIANT = {
  uploaded: "neutral",
  accepted: "success",
  rejected: "error",
} as const;

/**
 * One KYC document. The signed URL is minted only when the admin clicks (each mint is audited
 * server-side), lives in component state only (never in the URL, storage or a cache), and is
 * dropped when it expires or the component unmounts. It opens in a new tab with `noopener`.
 */
/** The two admin calls a viewer needs; pandit accounts and hiring applications each have them. */
export interface DocumentSource {
  documentUrl: (
    ownerId: string,
    documentId: string,
  ) => Promise<{ url: string; expiresAt: string }>;
  reviewDocument: (
    ownerId: string,
    documentId: string,
    input: { review: Exclude<DocumentReview, "uploaded">; note?: string },
  ) => Promise<DocumentSummary>;
}

export function DocumentViewer({
  panditId,
  doc,
  canReview,
  canView = true,
  onReviewed,
  source = adminPanditsApi,
}: {
  /** The id of the pandit (or hiring application) the document belongs to. */
  panditId: string;
  /** Which API to call. Defaults to the pandit onboarding one. */
  source?: DocumentSource;
  doc: DocumentSummary;
  canReview: boolean;
  /** Needs `pandits.documents`: without it only the file's details show, never a link. */
  canView?: boolean;
  onReviewed: (doc: DocumentSummary) => void;
}) {
  const t = useTranslations("admin.documents");
  const kinds = useTranslations("pandit.documents.kind");
  const locale = useLocale();
  const link = useApiAction();
  const review = useApiAction();
  const [signed, setSigned] = useState<{ url: string; expiresAt: string } | null>(null);
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState("");

  // Drop the link the moment it expires.
  useEffect(() => {
    if (!signed) return;
    const ms = new Date(signed.expiresAt).getTime() - Date.now();
    const timer = setTimeout(() => setSigned(null), Math.max(ms, 0));
    return () => clearTimeout(timer);
  }, [signed]);

  async function mint() {
    const r = await link.run(() => source.documentUrl(panditId, doc.id));
    if (r.ok) setSigned(r.value);
  }

  async function decide(decision: "accepted" | "rejected") {
    const r = await review.run(() =>
      source.reviewDocument(panditId, doc.id, {
        review: decision,
        ...(note.trim() ? { note: note.trim() } : {}),
      }),
    );
    if (r.ok) {
      onReviewed(r.value);
      setRejecting(false);
      setNote("");
    }
  }

  return (
    <li
      className="flex flex-col gap-3 rounded-lg border border-ctx-line p-4"
      data-testid={`admin-doc-${doc.id}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="type-label text-ctx-heading">{kinds(doc.kind)}</span>
        <Badge variant={REVIEW_VARIANT[doc.review]}>{t(`review.${doc.review}`)}</Badge>
      </div>
      <p className="type-body-sm text-ctx-muted">
        {t("meta", {
          type: doc.mimeType === "application/pdf" ? "PDF" : "Image",
          size: formatBytes(doc.sizeBytes),
          date: formatDateTime(doc.uploadedAt, locale),
        })}
      </p>
      {doc.reviewNote ? (
        <p className="type-body-sm text-ctx-body">{doc.reviewNote}</p>
      ) : null}

      {!canView ? <p className="type-body-sm text-ctx-muted">{t("noAccess")}</p> : null}
      {canView ? (
        <div className="flex flex-wrap items-center gap-3">
          {signed ? (
            <Button asChild size="sm" variant="primary-light">
              <a href={signed.url} target="_blank" rel="noopener noreferrer">
                <ExternalLinkIcon aria-hidden="true" className="size-4" />
                {t("openLink")}
              </a>
            </Button>
          ) : (
            <Button
              size="sm"
              variant="secondary-light"
              onClick={() => void mint()}
              disabled={link.busy}
            >
              {link.busy ? t("preparing") : t("view")}
            </Button>
          )}
          {signed ? (
            <span className="type-body-sm text-ctx-muted">{t("expires")}</span>
          ) : null}
        </div>
      ) : null}
      {link.error ? <ErrorNotice>{link.error}</ErrorNotice> : null}

      {canView && canReview ? (
        <div className="flex flex-col gap-3 border-t border-ctx-line pt-3">
          {rejecting ? (
            <Field label={t("rejectNote")} hint={t("rejectNoteHint")}>
              {(p) => (
                <Input
                  {...p}
                  maxLength={300}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
              )}
            </Field>
          ) : null}
          <div className="flex flex-wrap gap-3">
            {!rejecting ? (
              <>
                <Button
                  size="sm"
                  variant="secondary-light"
                  disabled={review.busy || doc.review === "accepted"}
                  onClick={() => void decide("accepted")}
                >
                  {t("accept")}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={review.busy || doc.review === "rejected"}
                  onClick={() => setRejecting(true)}
                >
                  {t("reject")}
                </Button>
              </>
            ) : (
              <>
                <Button
                  size="sm"
                  disabled={review.busy}
                  onClick={() => void decide("rejected")}
                >
                  {t("confirmReject")}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setRejecting(false)}>
                  {t("cancel")}
                </Button>
              </>
            )}
          </div>
          {review.error ? <ErrorNotice>{review.error}</ErrorNotice> : null}
        </div>
      ) : null}
    </li>
  );
}
