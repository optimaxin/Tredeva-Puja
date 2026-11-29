"use client";

import { useTranslations } from "next-intl";
import { useSignOut } from "@/components/auth/use-sign-out";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { formatBps } from "@/lib/bookings/money";
import { useSession } from "@/lib/session";
import { PasswordForm } from "./change-password";
import { useTemplePortal } from "./portal-context";
import { TempleShell } from "./temple-shell";

/** /temple-portal/account: who is signed in, for which temple, the role, and the password form. */
export function AccountView() {
  const t = useTranslations("templePortal.account");
  const { me, caps, templeName } = useTemplePortal();
  const { me: session } = useSession();
  const signOut = useSignOut();
  const rows: [string, string][] = [
    [t("name"), me.user.displayName ?? session?.displayName ?? "–"],
    [t("role"), t(`roleName.${me.user.portalRole}`)],
    [t("temple"), `${templeName}, ${me.temple.city}`],
    [t("templeStatus"), t(`templeStatusName.${me.temple.status}`)],
    [t("commission"), formatBps(me.temple.commissionBps)],
    [t("payouts"), t(`linkedName.${me.linkedAccountStatus}`)],
  ];
  return (
    <TempleShell title={t("title")} lead={t("lead")} wide={false}>
      <div className="flex flex-col gap-8">
        <Card className="flex flex-col gap-4">
          <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-[minmax(8rem,12rem)_1fr]">
            {rows.map(([label, value]) => (
              <div key={label} className="contents">
                <dt className="type-body-sm text-ctx-muted">{label}</dt>
                <dd className="type-body-sm [overflow-wrap:anywhere] text-ctx-heading">
                  {value}
                </dd>
              </div>
            ))}
          </dl>
          <p className="type-body-sm text-ctx-muted">
            {t(`roleExplain.${me.user.portalRole}`)}
          </p>
          {caps.blockedReason === "suspended" ? (
            <p className="type-body-sm text-warning-ink">{t("suspendedNote")}</p>
          ) : null}
          <div>
            <Button variant="secondary-light" onClick={() => void signOut()}>
              {t("signOut")}
            </Button>
          </div>
        </Card>
        <section className="flex flex-col gap-4" aria-labelledby="account-password">
          <h2 id="account-password" className="type-h2 text-ctx-heading">
            {t("passwordTitle")}
          </h2>
          <PasswordForm />
        </section>
      </div>
    </TempleShell>
  );
}
