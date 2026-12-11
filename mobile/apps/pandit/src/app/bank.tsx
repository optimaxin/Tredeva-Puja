import { Stack } from "expo-router";
import { useCallback, useMemo, useState } from "react";
import { isApiError } from "@tredeva/shared";
import { useAuth } from "@tredeva/app-kit";
import { panditApi, type PanditApplication } from "../api";
import { BankForm } from "../components/bank-form";
import { ResourceView } from "../components/resource-view";
import { Banner, Body, Screen } from "../components/ui";
import { useCat } from "../hooks/use-cat";
import { useResource } from "../hooks/use-resource";

/** /pandit/bank: bank details for payouts, after the account exists. */
export default function BankScreen() {
  const { c } = useCat();
  const { send } = useAuth();
  const api = useMemo(() => panditApi(send), [send]);
  const load = useCallback(async () => {
    try {
      return await api.getApplication();
    } catch (e) {
      if (isApiError(e) && e.code === "APPLICATION_NOT_FOUND") return null;
      throw e;
    }
  }, [api]);
  const { state, reload } = useResource(load);
  return (
    <Screen>
      <Stack.Screen options={{ title: c("pandit.bankPage.title") }} />
      <Body muted>{c("pandit.bankPage.lead")}</Body>
      <ResourceView state={state} reload={reload}>
        {(app) => (app === null ? <Banner tone="info">{c("pandit.availability.noApplication")}</Banner> : <Saved app={app} />)}
      </ResourceView>
    </Screen>
  );
}

function Saved({ app: initial }: { app: PanditApplication }) {
  const { c } = useCat();
  const [app, setApp] = useState(initial);
  const [saved, setSaved] = useState(false);
  return (
    <>
      {saved ? <Banner tone="ok">{c("pandit.bankPage.saved")}</Banner> : null}
      {/* A new key re-reads the saved account after each save. */}
      <BankForm
        key={app.bank?.updatedAt ?? "none"}
        app={app}
        nextLabel={c("pandit.bankPage.save")}
        onSaved={(next) => {
          setApp(next);
          setSaved(true);
        }}
      />
    </>
  );
}
