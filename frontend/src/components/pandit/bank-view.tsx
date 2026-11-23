"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import {
  ErrorNotice,
  ListSkeleton,
  SuccessNotice,
  useIdentityErrorMessage,
} from "@/components/account/feedback";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Link } from "@/i18n/navigation";
import type { PanditApplication } from "@/lib/api/pandit";
import { PanditShell } from "./pandit-shell";
import { useApplication } from "./use-application";
import { BankStep } from "./wizard-steps";

/** /pandit/bank: bank details for payouts, after the account exists (not part of the hiring form). */
export function BankView() {
  const t = useTranslations("pandit");
  const describe = useIdentityErrorMessage();
  const { state, reload } = useApplication();

  return (
    <PanditShell title={t("bankPage.title")} lead={t("bankPage.lead")}>
      {state.status === "loading" ? (
        <ListSkeleton rows={2} label={t("loading")} />
      ) : state.status === "error" ? (
        <ErrorNotice onRetry={reload} retryLabel={t("retry")}>
          {describe(state.error)}
        </ErrorNotice>
      ) : state.data === null ? (
        <Card className="flex flex-col gap-4">
          <p className="type-body text-ctx-body">{t("availability.noApplication")}</p>
          <div>
            <Button asChild>
              <Link href="/pandit">{t("availability.goDashboard")}</Link>
            </Button>
          </div>
        </Card>
      ) : (
        <BankForm initial={state.data} />
      )}
    </PanditShell>
  );
}

function BankForm({ initial }: { initial: PanditApplication }) {
  const t = useTranslations("pandit.bankPage");
  const [app, setApp] = useState(initial);
  const [saved, setSaved] = useState<string | null>(null);
  return (
    <Card className="flex flex-col gap-6">
      <BankStep
        // A new key re-reads the saved account after each save.
        key={app.bank?.updatedAt ?? "none"}
        app={app}
        nextLabel={t("save")}
        onSaved={(next) => {
          setApp(next);
          setSaved(t("saved"));
        }}
        onDocuments={{ uploaded: () => undefined, deleted: () => undefined }}
      />
      <SuccessNotice message={saved} />
    </Card>
  );
}
