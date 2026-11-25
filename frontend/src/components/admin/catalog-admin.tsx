"use client";

import { useTranslations } from "next-intl";
import { useCallback, useId, useState, type KeyboardEvent } from "react";
import { ErrorNotice, ListSkeleton } from "@/components/account/feedback";
import { useResource } from "@/components/account/use-resource";
import { cn } from "@/lib/utils";
import {
  adminCatalogApi,
  type AdminFestival,
  type AdminPuja,
  type AdminTaxon,
} from "@/lib/api/admin-catalog";
import { FestivalsTab } from "./catalog-festivals";
import { PujaEditor } from "./catalog-puja-editor";
import { PujasTab } from "./catalog-pujas";
import { TaxonTab } from "./catalog-taxa";

const TABS = ["pujas", "categories", "deities", "festivals"] as const;
type Tab = (typeof TABS)[number];

type PujaView = { kind: "list" } | { kind: "new" } | { kind: "edit"; id: string };

/** Loads one puja, then hands it to the editor. */
function PujaEditorLoader({
  id,
  categories,
  deities,
  onBack,
  onCreated,
  onChanged,
}: {
  id: string;
  categories: AdminTaxon[];
  deities: AdminTaxon[];
  onBack: () => void;
  onCreated: (p: AdminPuja) => void;
  onChanged: () => void;
}) {
  const t = useTranslations("admin.catalog");
  const load = useCallback(() => adminCatalogApi.pujas.get(id), [id]);
  const { state, reload } = useResource<AdminPuja>(load);
  if (state.status === "loading") return <ListSkeleton rows={4} label={t("loading")} />;
  if (state.status === "error")
    return (
      <ErrorNotice onRetry={reload} retryLabel={t("retry")}>
        {t("loadError")}
      </ErrorNotice>
    );
  return (
    <PujaEditor
      key={state.data.id}
      puja={state.data}
      categories={categories}
      deities={deities}
      onBack={onBack}
      onCreated={onCreated}
      onChanged={onChanged}
    />
  );
}

/** /admin/catalog: pujas, categories, deities and festivals in one place (catalog.manage). */
export function CatalogAdmin() {
  const t = useTranslations("admin.catalog");
  const baseId = useId();
  const [tab, setTab] = useState<Tab>("pujas");
  const [view, setView] = useState<PujaView>({ kind: "list" });
  const [version, setVersion] = useState(0);

  const loadCategories = useCallback(() => adminCatalogApi.categories.list(), []);
  const loadDeities = useCallback(() => adminCatalogApi.deities.list(), []);
  const loadFestivals = useCallback(() => adminCatalogApi.festivals.list(), []);
  const categories = useResource<AdminTaxon[]>(loadCategories);
  const deities = useResource<AdminTaxon[]>(loadDeities);
  const festivals = useResource<AdminFestival[]>(loadFestivals);

  const categoryList = categories.state.status === "ready" ? categories.state.data : [];
  const deityList = deities.state.status === "ready" ? deities.state.data : [];

  function onKeyDown(e: KeyboardEvent<HTMLButtonElement>, index: number) {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = TABS[(index + step + TABS.length) % TABS.length]!;
    setTab(next);
    setView({ kind: "list" });
    document.getElementById(`${baseId}-tab-${next}`)?.focus();
  }

  const editing = tab === "pujas" && view.kind !== "list";

  return (
    <div className="flex flex-col gap-6">
      {!editing ? (
        <>
          <header>
            <h1 className="type-h1 text-ctx-heading">{t("title")}</h1>
            <p className="mt-3 max-w-2xl type-lead text-ctx-body">{t("lead")}</p>
          </header>
          <div
            role="tablist"
            aria-label={t("tabs.label")}
            className="flex flex-wrap gap-2"
          >
            {TABS.map((key, i) => (
              <button
                key={key}
                type="button"
                role="tab"
                id={`${baseId}-tab-${key}`}
                aria-selected={tab === key}
                aria-controls={`${baseId}-panel-${key}`}
                tabIndex={tab === key ? 0 : -1}
                onKeyDown={(e) => onKeyDown(e, i)}
                onClick={() => {
                  setTab(key);
                  setView({ kind: "list" });
                }}
                className={cn(
                  "min-h-11 rounded-pill border px-5 type-label transition-colors",
                  tab === key
                    ? "border-transparent bg-ctx-solid text-ctx-solid-fg"
                    : "border-ctx-line text-ctx-heading hover:bg-ctx-line",
                )}
              >
                {t(`tabs.${key}`)}
              </button>
            ))}
          </div>
        </>
      ) : null}

      <div
        role="tabpanel"
        id={`${baseId}-panel-${tab}`}
        aria-labelledby={`${baseId}-tab-${tab}`}
      >
        {tab === "pujas" ? (
          view.kind === "list" ? (
            <PujasTab
              categories={categoryList}
              version={version}
              onNew={() => setView({ kind: "new" })}
              onOpen={(id) => setView({ kind: "edit", id })}
            />
          ) : view.kind === "new" ? (
            <PujaEditor
              puja={null}
              categories={categoryList}
              deities={deityList}
              onBack={() => setView({ kind: "list" })}
              onCreated={(p) => {
                setVersion((v) => v + 1);
                setView({ kind: "edit", id: p.id });
              }}
            />
          ) : (
            <PujaEditorLoader
              key={view.id}
              id={view.id}
              categories={categoryList}
              deities={deityList}
              onBack={() => setView({ kind: "list" })}
              onCreated={(p) => setView({ kind: "edit", id: p.id })}
              onChanged={() => setVersion((v) => v + 1)}
            />
          )
        ) : tab === "categories" ? (
          <TaxonTab kind="categories" resource={categories} />
        ) : tab === "deities" ? (
          <TaxonTab kind="deities" resource={deities} />
        ) : (
          <FestivalsTab resource={festivals} />
        )}
      </div>
    </div>
  );
}
