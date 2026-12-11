import { useRouter } from "expo-router";
import { PortalScreen } from "../../components/portal";
import { BigButton, H1 } from "../../components/ui";
import { usePortal } from "../../state/portal";
import { useT } from "../../strings";

/** The rest of the web portal's navigation. Requests are for managers and owners only (as on the web). */
export default function More() {
  const { tp, tl } = useT();
  const router = useRouter();
  const { caps } = usePortal();
  const go = (path: string) => () => router.push(path as never);
  return (
    <PortalScreen>
      <H1>{tl("moreTitle")}</H1>
      <BigButton variant="secondary" label={tp("nav.offerings")} onPress={go("/offerings")} />
      <BigButton variant="secondary" label={tp("nav.pujas")} onPress={go("/pujas")} />
      {caps.canDecide ? <BigButton variant="secondary" label={tp("nav.requests")} onPress={go("/requests")} /> : null}
      <BigButton variant="secondary" label={tp("nav.settlements")} onPress={go("/settlements")} />
      <BigButton variant="secondary" label={tp("nav.account")} onPress={go("/account")} />
    </PortalScreen>
  );
}
