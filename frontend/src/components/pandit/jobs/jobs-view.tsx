"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import {
  ErrorNotice,
  ListSkeleton,
  useIdentityErrorMessage,
} from "@/components/account/feedback";
import { PanditShell } from "@/components/pandit/pandit-shell";
import { panditJobsApi as defaultApi, type PanditJobsApi } from "@/lib/api/pandit-jobs";
import { OfferCard } from "./offer-card";
import { ScheduleList } from "./schedule-list";
import { useOffers } from "./use-offers";

type Api = Pick<PanditJobsApi, "offers" | "accept" | "reject" | "list">;

/** /pandit/jobs: live offers (60 s each) on top, then today / upcoming / past. */
export function JobsView({ api = defaultApi }: { api?: Api }) {
  const t = useTranslations("jobs");
  const describe = useIdentityErrorMessage();
  const { offers, loading, error, announced, remove, reload } = useOffers(api);
  const [accepted, setAccepted] = useState(0);

  return (
    <PanditShell title={t("title")} lead={t("lead")}>
      <div className="flex flex-col gap-10">
        <section aria-labelledby="offers-title" className="flex flex-col gap-4">
          <h2 id="offers-title" className="type-h2 text-ctx-heading">
            {t("offers.title")}
          </h2>
          {/* Announces a newly arrived offer to screen readers (the list below stays quiet). */}
          <p
            role="status"
            aria-live="assertive"
            className="sr-only"
            data-testid="offer-announcer"
          >
            {announced ? t("offers.announce", { name: announced.puja.nameEn }) : ""}
          </p>
          {loading ? <ListSkeleton rows={1} label={t("offers.loading")} /> : null}
          {!loading && error ? (
            <ErrorNotice onRetry={reload} retryLabel={t("offers.retry")}>
              {t("offers.loadError")} {describe(error)}
            </ErrorNotice>
          ) : null}
          {!loading && !error && offers.length === 0 ? (
            <p className="type-body text-ctx-muted" data-testid="offers-empty">
              {t("offers.empty")}
            </p>
          ) : null}
          <ul
            className="flex flex-col gap-4"
            aria-live="polite"
            aria-relevant="additions removals"
          >
            {offers.map((offer) => (
              <li key={offer.id}>
                <OfferCard
                  offer={offer}
                  api={api}
                  onGone={(id) => {
                    remove(id);
                    setAccepted((n) => n + 1);
                  }}
                />
              </li>
            ))}
          </ul>
        </section>
        <ScheduleList api={api} refreshKey={accepted} />
      </div>
    </PanditShell>
  );
}
