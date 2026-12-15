"use client";

import { SearchIcon, XIcon } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import {
  ErrorNotice,
  ListSkeleton,
  useIdentityErrorMessage,
} from "@/components/account/feedback";
import { useKeyedResource } from "@/components/account/use-keyed-resource";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/field";
import { Pill } from "@/components/ui/badge";
import { libraryApi, type LibraryApi } from "@/lib/api/library";
import {
  EMPTY_FILTERS,
  filtersToParams,
  filtersToSearch,
  hasActiveFilters,
  parseFilters,
  type LibraryFilters,
} from "@/lib/library/filters";
import { pickText } from "@/lib/library/format";
import {
  DIFFICULTIES,
  type TaxonRef,
  type VideoCard,
  type VideoPage,
} from "@/lib/library/types";
import { useSession } from "@/lib/session";
import { VideoCardView } from "./video-card";

export type FilterOption = TaxonRef;

// The page is static (ISR), so the filters live in the URL and are read on the client only.
// useSyncExternalStore gives "no filters" on the server and the first client render (no hydration
// mismatch) and the real query string right after.
const urlListeners = new Set<() => void>();
function subscribeUrl(cb: () => void) {
  urlListeners.add(cb);
  window.addEventListener("popstate", cb);
  return () => {
    urlListeners.delete(cb);
    window.removeEventListener("popstate", cb);
  };
}
const readSearch = () => window.location.search;
const serverSearch = () => "";
function writeSearch(search: string) {
  try {
    window.history.replaceState(null, "", `${window.location.pathname}${search}`);
  } catch {
    /* not worth failing for */
  }
  urlListeners.forEach((l) => l());
}

/**
 * The library list: search, filters (deity, puja, festival, difficulty, free vs premium), a grid
 * with "load more", and (signed in) a continue-watching row. The server renders the first page
 * and the option lists (ISR); every filter change refetches from the API in the browser.
 */
export function LibraryBrowser({
  initial,
  deities,
  pujas,
  festivals,
  api = libraryApi,
}: {
  initial: VideoPage | null;
  deities: FilterOption[];
  pujas: FilterOption[];
  festivals: FilterOption[];
  api?: Pick<LibraryApi, "list" | "continueWatching">;
}) {
  const t = useTranslations("library");
  const td = useTranslations("library.difficulty");
  const locale = useLocale();
  const describe = useIdentityErrorMessage();
  const { status: sessionStatus } = useSession();

  const search = useSyncExternalStore(subscribeUrl, readSearch, serverSearch);
  const filters = useMemo(() => parseFilters(search), [search]);
  const key = filtersToSearch(filters);
  const setFilters = (next: LibraryFilters) => writeSearch(filtersToSearch(next));

  // The search box types into a draft; a short pause commits it to the URL.
  const [draft, setDraft] = useState<string | null>(null);
  const searchText = draft ?? filters.q;
  useEffect(() => {
    if (draft === null) return;
    const id = setTimeout(() => {
      setFilters({ ...filters, q: draft.trim() });
      setDraft(null);
    }, 300);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft]);

  // The server-rendered page answers the unfiltered view; anything else is fetched.
  const useInitial = initial !== null && key === "";
  const { state: fetched, reload } = useKeyedResource(useInitial ? "initial" : key, () =>
    useInitial ? Promise.resolve(initial) : api.list(filtersToParams(filters)),
  );
  const [extra, setExtra] = useState<{
    key: string;
    items: VideoCard[];
    nextCursor: string | null;
  } | null>(null);
  const [more, setMore] = useState(false);
  const [moreError, setMoreError] = useState<unknown>(null);
  const added = extra && extra.key === key ? extra : null;
  const baseState: "loading" | "ready" | "error" =
    useInitial || fetched.status !== "loading"
      ? useInitial
        ? "ready"
        : fetched.status
      : "loading";
  const page = useInitial ? initial : fetched.status === "ready" ? fetched.data : null;
  const items = page ? [...page.items, ...(added?.items ?? [])] : [];
  const nextCursor = page ? (added ? added.nextCursor : page.nextCursor) : null;
  const state = moreError ? "error" : baseState;
  const error = moreError ?? (fetched.status === "error" ? fetched.error : null);

  async function loadMore() {
    if (!nextCursor || more) return;
    setMore(true);
    try {
      const p = await api.list(filtersToParams(filters, nextCursor));
      setExtra({
        key,
        items: [...(added?.items ?? []), ...p.items],
        nextCursor: p.nextCursor,
      });
    } catch (e) {
      setMoreError(e);
    } finally {
      setMore(false);
    }
  }
  const retry = () => {
    setMoreError(null);
    reload();
  };

  // Continue watching (signed in only; quiet when it fails or is empty).
  const [continued, setContinued] = useState<VideoCard[]>([]);
  useEffect(() => {
    if (sessionStatus !== "authenticated") return;
    let cancelled = false;
    api.continueWatching().then(
      (r) => {
        if (!cancelled) setContinued(r.items.filter((v) => !v.progress?.completed));
      },
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [api, sessionStatus]);

  const set = (patch: Partial<LibraryFilters>) => setFilters({ ...filters, ...patch });
  const clear = () => {
    setDraft(null);
    setFilters(EMPTY_FILTERS);
  };
  const names = (list: FilterOption[]) =>
    list.map((o) => (
      <option key={o.slug} value={o.slug}>
        {pickText(o.nameEn, o.nameHi, locale)}
      </option>
    ));

  return (
    <div className="flex flex-col gap-8">
      {continued.length > 0 && !hasActiveFilters(filters) ? (
        <section
          aria-labelledby="continue-title"
          className="flex flex-col gap-4"
          data-testid="continue-row"
        >
          <h2 id="continue-title" className="type-h3 text-ctx-heading">
            {t("continue.title")}
          </h2>
          <ul className="-mx-1 flex snap-x gap-4 overflow-x-auto px-1 pb-2">
            {continued.map((v) => (
              <li key={v.slug} className="w-64 shrink-0 snap-start sm:w-72">
                <VideoCardView video={v} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <form
        role="search"
        aria-label={t("filters.label")}
        onSubmit={(e) => {
          e.preventDefault();
          setDraft(null);
          set({ q: searchText.trim() });
        }}
        className="flex flex-col gap-4"
      >
        <div className="relative max-w-2xl">
          <SearchIcon
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-4 size-5 -translate-y-1/2 text-ctx-muted"
          />
          <Input
            type="search"
            aria-label={t("filters.search")}
            placeholder={t("filters.searchPlaceholder")}
            value={searchText}
            onChange={(e) => setDraft(e.target.value)}
            className="pl-12"
            maxLength={100}
          />
        </div>
        <div className="grid grid-cols-1 gap-3 min-[480px]:grid-cols-2 lg:grid-cols-4">
          <Field label={t("filters.deity")}>
            {(p) => (
              <Select
                {...p}
                value={filters.deity}
                onChange={(e) => set({ deity: e.target.value })}
              >
                <option value="">{t("filters.all")}</option>
                {names(deities)}
              </Select>
            )}
          </Field>
          <Field label={t("filters.puja")}>
            {(p) => (
              <Select
                {...p}
                value={filters.puja}
                onChange={(e) => set({ puja: e.target.value })}
              >
                <option value="">{t("filters.all")}</option>
                {names(pujas)}
              </Select>
            )}
          </Field>
          <Field label={t("filters.festival")}>
            {(p) => (
              <Select
                {...p}
                value={filters.festival}
                onChange={(e) => set({ festival: e.target.value })}
              >
                <option value="">{t("filters.all")}</option>
                {names(festivals)}
              </Select>
            )}
          </Field>
          <Field label={t("filters.difficulty")}>
            {(p) => (
              <Select
                {...p}
                value={filters.difficulty}
                onChange={(e) =>
                  set({ difficulty: e.target.value as LibraryFilters["difficulty"] })
                }
              >
                <option value="">{t("filters.all")}</option>
                {DIFFICULTIES.map((d) => (
                  <option key={d} value={d}>
                    {td(d)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </div>
        <div
          className="flex flex-wrap items-center gap-2"
          role="group"
          aria-label={t("filters.access")}
        >
          {(["", "free", "premium"] as const).map((a) => (
            <Pill
              key={a || "all"}
              selected={filters.access === a}
              onClick={() => set({ access: a })}
              className="min-h-11"
            >
              {a === "" ? t("filters.accessAll") : t(`filters.${a}`)}
            </Pill>
          ))}
          {hasActiveFilters(filters) ? (
            <Button type="button" variant="ghost" size="sm" onClick={clear}>
              <XIcon aria-hidden="true" className="size-5" />
              {t("filters.clear")}
            </Button>
          ) : null}
        </div>
      </form>

      <section
        aria-label={t("list.label")}
        aria-busy={state === "loading"}
        className="flex flex-col gap-6"
      >
        {state === "loading" ? <ListSkeleton rows={2} label={t("list.loading")} /> : null}
        {state === "error" ? (
          <ErrorNotice onRetry={retry} retryLabel={t("list.retry")}>
            {t("list.error")} {describe(error)}
          </ErrorNotice>
        ) : null}
        {state === "ready" && items.length === 0 ? (
          <p className="type-body text-ctx-body" data-testid="library-empty">
            {hasActiveFilters(filters) ? t("list.emptyFiltered") : t("list.empty")}
          </p>
        ) : null}
        {state !== "error" && items.length > 0 ? (
          <ul className="grid gap-6 min-[640px]:grid-cols-2 lg:grid-cols-3">
            {items.map((v) => (
              <li key={v.slug}>
                <VideoCardView video={v} />
              </li>
            ))}
          </ul>
        ) : null}
        {state === "ready" && nextCursor ? (
          <Button
            variant="secondary-light"
            className="self-center"
            onClick={() => void loadMore()}
            loading={more}
            loadingLabel={t("list.loading")}
          >
            {t("list.loadMore")}
          </Button>
        ) : null}
      </section>
    </div>
  );
}
