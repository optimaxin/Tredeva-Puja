"use client";

import { SearchIcon } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState } from "react";
import { Link } from "@/i18n/navigation";
import { getApiBaseUrl } from "@/lib/api/client";
import { formatPaise, pujaName } from "@/lib/catalog/format";
import type { PujaHit } from "@/lib/catalog/types";

const MIN_CHARS = 2;
const DEBOUNCE_MS = 200;

type State =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "done"; hits: PujaHit[] }
  | { kind: "error" };

/**
 * Autocomplete over GET /pujas/search. A combobox with a listbox of links: arrow keys move, Enter opens the
 * highlighted puja, Escape closes. Stale responses are ignored (latest request wins).
 */
export function PujaSearch({ className }: { className?: string }) {
  const t = useTranslations("catalog.search");
  const locale = useLocale();
  const [query, setQuery] = useState("");
  const [state, setState] = useState<State>({ kind: "idle" });
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const listId = useId();
  const seq = useRef(0);
  const input = useRef<HTMLInputElement>(null);
  const root = useRef<HTMLDivElement>(null);

  const trimmed = query.trim();
  const searchable = trimmed.length >= MIN_CHARS;

  useEffect(() => {
    if (!searchable) return;
    const mine = ++seq.current;
    const timer = setTimeout(async () => {
      setState({ kind: "loading" });
      try {
        const url = `${getApiBaseUrl()}/api/v1/pujas/search?${new URLSearchParams({ q: trimmed, limit: "8" })}`;
        const res = await fetch(url, { headers: { Accept: "application/json" } });
        if (!res.ok) throw new Error(String(res.status));
        const body = (await res.json()) as { items: PujaHit[] };
        if (mine === seq.current) {
          setState({ kind: "done", hits: body.items });
          setActive(-1);
        }
      } catch {
        if (mine === seq.current) setState({ kind: "error" });
      }
    }, DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [trimmed, searchable]);

  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  const hits = state.kind === "done" && searchable ? state.hits : [];
  const showPanel = open && searchable;

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      setOpen(false);
      setActive(-1);
    } else if (e.key === "ArrowDown" && hits.length) {
      e.preventDefault();
      setOpen(true);
      setActive((a) => (a + 1) % hits.length);
    } else if (e.key === "ArrowUp" && hits.length) {
      e.preventDefault();
      setActive((a) => (a <= 0 ? hits.length - 1 : a - 1));
    } else if (e.key === "Enter" && active >= 0 && hits[active]) {
      e.preventDefault();
      (
        document.getElementById(`${listId}-${active}`) as HTMLAnchorElement | null
      )?.click();
    }
  };

  let status = "";
  if (searchable) {
    if (state.kind === "loading") status = t("loading");
    else if (state.kind === "error") status = t("error");
    else if (state.kind === "done")
      status = hits.length ? t("count", { count: hits.length }) : t("none");
  }

  return (
    <div ref={root} className={className}>
      <label
        htmlFor={`${listId}-input`}
        className="mb-2 block type-label text-ctx-heading"
      >
        {t("label")}
      </label>
      <div className="relative">
        <SearchIcon
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-4 size-5 -translate-y-1/2 text-ctx-placeholder"
        />
        <input
          ref={input}
          id={`${listId}-input`}
          type="search"
          role="combobox"
          aria-expanded={showPanel && hits.length > 0}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
          autoComplete="off"
          spellCheck={false}
          value={query}
          placeholder={t("placeholder")}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
            if (e.target.value.trim().length < MIN_CHARS) setState({ kind: "idle" });
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={onKeyDown}
          className="block min-h-14 w-full rounded-md border-[1.5px] border-ctx-field-border bg-ctx-field py-4 pr-5 pl-12 text-base text-ctx-field-text placeholder:text-ctx-placeholder focus:border-ctx-field-focus focus:shadow-[0_0_0_4px_var(--ctx-field-halo)] focus:outline-none"
        />
        {showPanel ? (
          <ul
            id={listId}
            role="listbox"
            aria-label={t("results")}
            className="absolute inset-x-0 top-full z-30 mt-2 max-h-96 overflow-auto rounded-lg border border-ink/[0.08] bg-warm-white p-2 text-ink shadow-card"
          >
            {hits.map((h, i) => (
              <li key={h.id} role="presentation">
                <Link
                  id={`${listId}-${i}`}
                  role="option"
                  aria-selected={i === active}
                  href={`/pujas/${h.slug}`}
                  onClick={() => setOpen(false)}
                  className={`flex min-h-12 items-center justify-between gap-4 rounded-md px-3 py-2 ${i === active ? "bg-cream" : "hover:bg-cream"}`}
                >
                  <span className="flex flex-col">
                    <span className="type-label">{pujaName(h, locale)}</span>
                    {h.matchedAlias ? (
                      <span className="type-body-sm text-ink/70">
                        {t("alsoKnown", { alias: h.matchedAlias })}
                      </span>
                    ) : null}
                  </span>
                  {h.fromPricePaise !== null ? (
                    <span className="type-body-sm whitespace-nowrap text-gold-ink">
                      {formatPaise(h.fromPricePaise, locale)}
                    </span>
                  ) : null}
                </Link>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      <p
        role="status"
        aria-live="polite"
        className="mt-2 min-h-5 type-body-sm text-ctx-muted"
      >
        {status}
      </p>
    </div>
  );
}
