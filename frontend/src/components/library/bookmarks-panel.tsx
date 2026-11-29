"use client";

import { BookmarkIcon, Trash2Icon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { ErrorNotice, useIdentityErrorMessage } from "@/components/account/feedback";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/field";
import { Link } from "@/i18n/navigation";
import type { LibraryApi } from "@/lib/api/library";
import { signInHref } from "@/lib/auth/safe-redirect";
import { formatClock } from "@/lib/library/player/format";
import { BOOKMARK_LABEL_MAX, BOOKMARK_LIMIT, type Bookmark } from "@/lib/library/types";

/**
 * Bookmarks for one video: add at the current time (optional label), list, jump, delete. Signed-in
 * only; signed-out viewers get a sign-in link instead of a form.
 */
export function BookmarksPanel({
  slug,
  api,
  authenticated,
  positionMs,
  returnTo,
  onJump,
}: {
  slug: string;
  api: Pick<LibraryApi, "bookmarks" | "addBookmark" | "removeBookmark">;
  authenticated: boolean;
  positionMs: number;
  returnTo: string;
  onJump: (ms: number) => void;
}) {
  const t = useTranslations("library.bookmarks");
  const describe = useIdentityErrorMessage();
  const [items, setItems] = useState<Bookmark[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const load = useCallback(() => {
    api.bookmarks(slug).then(
      (r) => {
        setItems([...r.items].sort((a, b) => a.positionMs - b.positionMs));
        setLoaded(true);
      },
      (e: unknown) => {
        setError(e);
        setLoaded(true);
      },
    );
  }, [api, slug]);

  useEffect(() => {
    if (authenticated) load();
  }, [authenticated, load]);

  if (!authenticated) {
    return (
      <Card className="flex flex-col gap-3" data-testid="bookmarks-panel">
        <h2 className="type-h3 text-ctx-heading">{t("title")}</h2>
        <p className="type-body-sm text-ctx-body">{t("signInBody")}</p>
        <Button asChild variant="secondary-light" size="sm" className="self-start">
          <Link href={signInHref(returnTo)}>{t("signIn")}</Link>
        </Button>
      </Card>
    );
  }

  const full = items.length >= BOOKMARK_LIMIT;

  async function add(e: React.FormEvent) {
    e.preventDefault();
    if (busy || full) return;
    setBusy(true);
    setError(null);
    try {
      const created = await api.addBookmark(slug, {
        positionMs: Math.round(positionMs),
        ...(label.trim() ? { label: label.trim() } : {}),
      });
      setItems((prev) =>
        [...prev, created].sort((a, b) => a.positionMs - b.positionMs),
      );
      setLabel("");
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    const before = items;
    setItems((prev) => prev.filter((b) => b.id !== id));
    try {
      await api.removeBookmark(slug, id);
    } catch (err) {
      setItems(before);
      setError(err);
    }
  }

  return (
    <Card className="flex flex-col gap-3" data-testid="bookmarks-panel">
      <h2 className="type-h3 text-ctx-heading">{t("title")}</h2>
      <form onSubmit={add} className="flex flex-col gap-2 sm:flex-row">
        <label className="sr-only" htmlFor="bookmark-label">
          {t("labelField")}
        </label>
        <Input
          id="bookmark-label"
          value={label}
          maxLength={BOOKMARK_LABEL_MAX}
          placeholder={t("labelPlaceholder")}
          onChange={(e) => setLabel(e.target.value)}
          className="min-h-11 py-2"
        />
        <Button
          type="submit"
          variant="primary-light"
          size="sm"
          disabled={busy || full}
          className="shrink-0"
        >
          <BookmarkIcon aria-hidden="true" className="size-5" />
          {t("addAt", { time: formatClock(positionMs) })}
        </Button>
      </form>
      {full ? <p className="type-body-sm text-warning-ink">{t("limit")}</p> : null}
      {error ? <ErrorNotice>{describe(error)}</ErrorNotice> : null}
      {loaded && items.length === 0 ? (
        <p className="type-body-sm text-ctx-muted">{t("empty")}</p>
      ) : null}
      <ul className="flex flex-col gap-1">
        {items.map((b) => (
          <li key={b.id} className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => onJump(b.positionMs)}
              className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-md px-3 py-2 text-left type-body-sm text-ctx-body hover:bg-ctx-line"
            >
              <span className="shrink-0 tabular-nums text-ctx-heading">
                {formatClock(b.positionMs)}
              </span>
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                {b.label || t("noLabel")}
              </span>
            </button>
            <Button
              variant="ghost"
              size="icon"
              onClick={() => void remove(b.id)}
              aria-label={t("delete", { time: formatClock(b.positionMs) })}
            >
              <Trash2Icon aria-hidden="true" className="size-5" />
            </Button>
          </li>
        ))}
      </ul>
    </Card>
  );
}
