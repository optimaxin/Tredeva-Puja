"use client";

import { CheckIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  ErrorNotice,
  ListSkeleton,
  useIdentityErrorMessage,
} from "@/components/account/feedback";
import { useResource } from "@/components/account/use-resource";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Link } from "@/i18n/navigation";
import {
  panditApi,
  type Availability,
  type PanditApplication,
  type TrainingOverview,
} from "@/lib/api/pandit";
import { awaitingApproval, buildOnboardingItems } from "@/lib/pandit/onboarding";
import { useSession } from "@/lib/session";
import { cn } from "@/lib/utils";

interface Extras {
  training: TrainingOverview | null;
  availability: Availability | null;
}

/** Each part is optional: a part that fails to load just shows as "not done yet". */
async function loadExtras(): Promise<Extras> {
  const [training, availability] = await Promise.allSettled([
    panditApi.getTraining(),
    panditApi.getAvailability(),
  ]);
  if (training.status === "rejected" && availability.status === "rejected") {
    throw training.reason;
  }
  return {
    training: training.status === "fulfilled" ? training.value : null,
    availability: availability.status === "fulfilled" ? availability.value : null,
  };
}

/** The pandit's onboarding to-do list on the dashboard (accounts created by an admin). */
export function OnboardingChecklist({ app }: { app: PanditApplication }) {
  const t = useTranslations("pandit.onboarding");
  const describe = useIdentityErrorMessage();
  const { me } = useSession();
  // loadExtras is module-level, so it is already referentially stable.
  const { state, reload } = useResource<Extras>(loadExtras);

  return (
    <Card className="flex flex-col gap-4" data-testid="onboarding">
      <h2 className="type-h3 text-ctx-heading">{t("title")}</h2>
      <p className="type-body text-ctx-body">{t("lead")}</p>
      {state.status === "loading" ? (
        <ListSkeleton rows={1} label={t("loading")} />
      ) : state.status === "error" ? (
        <ErrorNotice onRetry={reload} retryLabel={t("retry")}>
          {describe(state.error)}
        </ErrorNotice>
      ) : (
        (() => {
          const items = buildOnboardingItems({
            mustChangePassword: me?.mustChangePassword ?? false,
            app,
            training: state.data.training,
            availability: state.data.availability,
          });
          const waiting = awaitingApproval(items);
          return (
            <>
              <ul className="flex flex-col gap-2">
                {items.map((item) => (
                  <li
                    key={item.key}
                    className={cn(
                      "flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3",
                      item.done ? "border-ctx-line" : "border-warning/50",
                    )}
                  >
                    <span className="flex items-center gap-2 type-body-sm text-ctx-heading">
                      <span
                        aria-hidden="true"
                        className={cn(
                          "flex size-5 items-center justify-center rounded-full text-xs",
                          item.done ? "text-white bg-success" : "border border-ctx-line",
                        )}
                      >
                        {item.done ? <CheckIcon className="size-3" /> : null}
                      </span>
                      {t(`items.${item.key}`)}
                      {item.detail && item.detail.total > 0
                        ? ` (${t("progress", item.detail)})`
                        : ""}
                      <span className="sr-only">{item.done ? t("done") : t("todo")}</span>
                    </span>
                    {!item.done && item.href ? (
                      <Button asChild variant="link" size="sm">
                        <Link href={item.href}>{t("open")}</Link>
                      </Button>
                    ) : null}
                  </li>
                ))}
              </ul>
              {waiting ? (
                <p
                  role="status"
                  className="rounded-lg border border-ctx-accent bg-gold/10 p-3 type-body-sm text-ctx-heading"
                >
                  {t("awaiting")}
                </p>
              ) : null}
            </>
          );
        })()
      )}
    </Card>
  );
}
