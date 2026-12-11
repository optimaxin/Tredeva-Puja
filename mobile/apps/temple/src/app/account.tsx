import Constants from "expo-constants";
import { useAuth, useI18n } from "@tredeva/app-kit";
import { PasswordForm } from "../components/password-form";
import { PortalScreen } from "../components/portal";
import { BigButton, Body, Card, H1, H2, Row } from "../components/ui";
import { formatBps } from "../lib/money";
import { usePortal } from "../state/portal";
import { useT } from "../strings";

/** Who is signed in, for which temple, what they can do, language, and the password form. */
export default function Account() {
  const { t, tp, tl } = useT();
  const { locale, setLocale } = useI18n();
  const { me, caps, templeName } = usePortal();
  const { me: session, signOut } = useAuth();
  return (
    <PortalScreen>
      <H1>{tp("account.title")}</H1>
      <Body muted>{tp("account.lead")}</Body>
      <Card>
        <Row label={tp("account.name")} value={me.user.displayName ?? session?.displayName ?? "–"} />
        <Row label={tp("account.role")} value={tp(`account.roleName.${me.user.portalRole}`)} />
        <Row label={tp("account.temple")} value={`${templeName}, ${me.temple.city}`} />
        <Row label={tp("account.templeStatus")} value={tp(`account.templeStatusName.${me.temple.status}`)} />
        <Row label={tp("account.commission")} value={formatBps(me.temple.commissionBps)} />
        <Row label={tp("account.payouts")} value={tp(`account.linkedName.${me.linkedAccountStatus}`)} />
        <Row label={tl("version")} value={Constants.expoConfig?.version ?? "?"} />
        <Body muted>{tp(`account.roleExplain.${me.user.portalRole}`)}</Body>
        {caps.blockedReason === "suspended" ? <Body>{tp("account.suspendedNote")}</Body> : null}
      </Card>
      <H2>{tl("language")}</H2>
      <BigButton variant="secondary" label={locale === "hi" ? "English" : "हिन्दी"} onPress={() => setLocale(locale === "hi" ? "en" : "hi")} />
      <H2>{tp("account.passwordTitle")}</H2>
      <PasswordForm />
      <BigButton variant="secondary" label={t("auth.signOut")} onPress={() => void signOut()} />
    </PortalScreen>
  );
}
