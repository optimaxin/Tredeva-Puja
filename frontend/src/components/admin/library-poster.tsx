"use client";

import { ImageIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { ErrorNotice, useIdentityErrorMessage } from "@/components/account/feedback";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import type { AdminLibraryApi } from "@/lib/api/admin-library";
import type { AdminVideoDetail } from "@/lib/library/types";

const POSTER_TYPES = ["image/jpeg", "image/png", "image/webp"];
const POSTER_MAX = 5 * 1024 * 1024;

/** Poster image: uploaded as the request body (JPEG, PNG or WebP, up to 5 MB). */
export function LibraryPoster({
  video,
  api,
  onChange,
}: {
  video: AdminVideoDetail;
  api: Pick<AdminLibraryApi, "uploadPoster">;
  onChange: (next: AdminVideoDetail) => void;
}) {
  const t = useTranslations("adminLibrary.poster");
  const describe = useIdentityErrorMessage();
  const input = useRef<HTMLInputElement | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [problem, setProblem] = useState<"type" | "size" | null>(null);

  async function pick(file: File) {
    setProblem(null);
    setError(null);
    if (!POSTER_TYPES.includes(file.type)) return setProblem("type");
    if (file.size > POSTER_MAX) return setProblem("size");
    setBusy(true);
    try {
      onChange(await api.uploadPoster(video.id, file));
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="flex flex-col gap-3" data-testid="poster">
      <h2 className="type-h3 text-ctx-heading">{t("title")}</h2>
      {video.posterUrl ? (
        // A CDN image of unknown size: plain img, constrained.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={video.posterUrl}
          alt={t("alt")}
          className="aspect-video w-full max-w-sm rounded-md object-cover"
        />
      ) : (
        <p className="type-body-sm text-ctx-muted">{t("none")}</p>
      )}
      <input
        ref={input}
        type="file"
        accept={POSTER_TYPES.join(",")}
        className="sr-only"
        aria-label={t("choose")}
        data-testid="poster-input"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void pick(f);
          e.target.value = "";
        }}
      />
      <Button
        variant="secondary-light"
        size="sm"
        className="self-start"
        disabled={busy}
        loading={busy}
        loadingLabel={t("uploading")}
        onClick={() => input.current?.click()}
      >
        <ImageIcon aria-hidden="true" className="size-5" />
        {video.posterUrl ? t("replace") : t("choose")}
      </Button>
      {problem ? <ErrorNotice>{t(`problem.${problem}`)}</ErrorNotice> : null}
      {error ? <ErrorNotice>{describe(error)}</ErrorNotice> : null}
    </Card>
  );
}
