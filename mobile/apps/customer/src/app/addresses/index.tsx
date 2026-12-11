import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { View } from "react-native";
import { Badge, Body, Button, Card, Empty, ErrorState, Loading, Row, Screen } from "../../components/ui";
import { ConfirmPanel, SuccessNote } from "../../components/account-ui";
import { ScreenTitle, useAccountApi, useTA } from "../../hooks/use-account";
import { errorMessage, useQuery } from "../../hooks/use-customer";
import { space } from "../../lib/design";
import { MAX_ADDRESSES, type AddressFull } from "../../lib/types-account";

/** Address book: list, add, edit, delete, set default (max 20). Parity with the web AddressesManager. */
export default function Addresses() {
  const api = useAccountApi();
  const router = useRouter();
  const { t } = useTA();
  const list = useQuery(() => api.addresses.list(), [api]);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const reload = list.reload;
  // Coming back from the add / edit form re-reads the list.
  useFocusEffect(useCallback(() => { reload(); }, [reload]));

  /** Home / Office are stored as those English words; show them in the reader's language. */
  const labelText = (label: string) => (label === "Home" ? t("account.addresses.form.labelHome") : label === "Office" ? t("account.addresses.form.labelOffice") : label);

  async function mutate(id: string, run: () => Promise<unknown>, success: string) {
    setBusyId(id);
    setNotice(null);
    setActionError(null);
    try {
      await run();
      setConfirmId(null);
      reload();
      setNotice(success);
    } catch (e) {
      setActionError(e);
    } finally {
      setBusyId(null);
    }
  }

  if (list.loading && !list.data) return <Screen><ScreenTitle title={t("account.addresses.title")} /><Loading label={t("account.common.loading")} /></Screen>;
  if (!list.data) return <Screen><ScreenTitle title={t("account.addresses.title")} /><ErrorState message={`${t("account.addresses.loadError")} ${errorMessage(t, list.error)}`} onRetry={list.reload} /></Screen>;
  const items = list.data;
  const atLimit = items.length >= MAX_ADDRESSES;

  const card = (a: AddressFull) => {
    const busy = busyId === a.id;
    return (
      <Card key={a.id}>
        <Row wrap>
          <View style={{ flex: 1 }}><Body bold>{labelText(a.label)}</Body></View>
          {a.isDefault ? <Badge title={t("account.addresses.default")} tone="success" /> : null}
          {a.latitude !== null && a.longitude !== null ? <Badge title={t("account.addresses.pinned")} tone="neutral" /> : null}
        </Row>
        <Body>
          {a.line1}{a.line2 ? `, ${a.line2}` : ""}{"\n"}{a.city}, {a.state} {a.pincode}
          {a.landmark ? `\n${t("account.addresses.nearLandmark", { landmark: a.landmark })}` : ""}
        </Body>
        {confirmId === a.id ? (
          <ConfirmPanel
            question={t("account.addresses.deleteQuestion", { label: labelText(a.label) })}
            confirmTitle={t("account.addresses.deleteConfirm")}
            keepTitle={t("account.addresses.deleteKeep")}
            busy={busy}
            onConfirm={() => void mutate(a.id, () => api.addresses.remove(a.id), t("account.addresses.deleted"))}
            onKeep={() => setConfirmId(null)}
          />
        ) : (
          <View style={{ gap: space.sm }}>
            <Button variant="secondary" title={t("account.common.edit")} disabled={busy} onPress={() => router.push(`/addresses/${a.id}` as never)} />
            {!a.isDefault ? (
              <Button variant="secondary" title={t("account.addresses.setDefault")} busy={busy}
                onPress={() => void mutate(a.id, () => api.addresses.update(a.id, { isDefault: true }), t("account.addresses.defaultSet"))} />
            ) : null}
            <Button variant="danger" title={t("account.common.delete")} disabled={busy} onPress={() => { setNotice(null); setActionError(null); setConfirmId(a.id); }} />
          </View>
        )}
      </Card>
    );
  };

  return (
    <Screen>
      <ScreenTitle title={t("account.addresses.title")} />
      <Body>{t("account.addresses.count", { count: items.length, max: MAX_ADDRESSES })}</Body>
      <Button title={t("account.addresses.add")} disabled={atLimit} reason={t("account.addresses.limitReached", { max: MAX_ADDRESSES })} onPress={() => router.push("/addresses/new")} />
      <SuccessNote message={notice} />
      {actionError ? <ErrorState message={errorMessage(t, actionError)} /> : null}
      {items.length === 0 ? <Empty title={t("account.addresses.emptyTitle")} body={t("account.addresses.emptyBody")} /> : items.map(card)}
    </Screen>
  );
}
