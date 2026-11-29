"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { SuccessNotice } from "@/components/account/feedback";
import { Card } from "@/components/ui/card";
import {
  adminTemplesApi as defaultApi,
  type AdminTemplesApi,
} from "@/lib/api/admin-temples";
import { TempleAdminFrame } from "./temple-admin-frame";
import { TempleForm } from "./temple-form";
import { TempleOnboarding } from "./temple-onboarding";

/** /admin/temples/<id>: the profile form and the onboarding wizard. */
export function TempleAdminOverview({
  id,
  api = defaultApi,
}: {
  id: string;
  api?: Pick<AdminTemplesApi, "temples">;
}) {
  const t = useTranslations("adminTemples.overview");
  const [notice, setNotice] = useState<string | null>(null);
  return (
    <TempleAdminFrame id={id} api={api}>
      {(temple, setTemple) => (
        <div className="flex flex-col gap-8">
          <Card>
            <h2 className="mb-4 type-h2 text-ctx-heading">{t("profile")}</h2>
            <SuccessNotice message={notice} />
            <TempleForm
              key={`${temple.id}-${temple.commissionBps}-${temple.name}`}
              initial={temple}
              submitLabel={t("save")}
              onSubmit={async (values) => {
                const { slug: _slug, ...patch } = values;
                void _slug;
                setTemple(await api.temples.update(temple.id, patch));
                setNotice(t("saved"));
              }}
            />
          </Card>
          <TempleOnboarding temple={temple} onUpdate={setTemple} api={api} />
        </div>
      )}
    </TempleAdminFrame>
  );
}
