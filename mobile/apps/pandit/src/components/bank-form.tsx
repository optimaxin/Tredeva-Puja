import { useMemo, useState } from "react";
import { useAuth } from "@tredeva/app-kit";
import { panditApi, type PanditApplication } from "../api";
import { useCat } from "../hooks/use-cat";
import { bankFromApp, bankPayload, hasErrors, validateBank, type BankValues } from "../lib/portal/application";
import { Field } from "./forms";
import { Banner, BigButton, Body } from "./ui";

/**
 * Bank details (web BankStep). The account number is write-only: with a bank already saved it may be left blank to
 * keep it, but only while holder and IFSC are unchanged (the API replaces the whole account in one PUT).
 */
export function BankForm({ app, onSaved, nextLabel }: { app: PanditApplication; onSaved: (app: PanditApplication) => void; nextLabel: string }) {
  const { c, err } = useCat();
  const { send } = useAuth();
  const api = useMemo(() => panditApi(send), [send]);
  const [v, setV] = useState<BankValues>(() => bankFromApp(app));
  const [errors, setErrors] = useState<ReturnType<typeof validateBank>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof BankValues>(k: K, value: string) => setV((s) => ({ ...s, [k]: value }));
  const hasExisting = app.bank !== null;
  const e = (k: keyof BankValues) => (errors[k] ? c(`pandit.apply.errors.${errors[k]}`) : null);

  async function submit() {
    const found = validateBank(v, app.bank);
    setErrors(found);
    if (hasErrors(found)) return;
    // Existing account and no new number typed: keep it, nothing to send.
    if (hasExisting && v.accountNumber.trim() === "") return onSaved(app);
    setBusy(true);
    setError(null);
    try {
      const bank = await api.saveBank(bankPayload(v));
      onSaved({ ...app, bank });
    } catch (x) {
      setError(err(x));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Body muted>{c("pandit.apply.bank.intro")}</Body>
      {app.bank ? (
        <Banner tone={app.bank.status === "failed" ? "error" : app.bank.status === "verified" ? "ok" : "info"}>
          {c("pandit.apply.bank.saved", { last4: app.bank.last4, status: c(`pandit.apply.bank.status.${app.bank.status}`) })}
          {app.bank.statusNote ? ` ${app.bank.statusNote}` : ""}
        </Banner>
      ) : null}
      <Field label={c("pandit.apply.bank.accountHolder")} value={v.accountHolder} onChangeText={(x) => set("accountHolder", x)} error={e("accountHolder")} required autoCapitalize="sentences" />
      <Field label={c("pandit.apply.bank.accountNumber")} value={v.accountNumber} onChangeText={(x) => set("accountNumber", x)} error={e("accountNumber")} required={!hasExisting} hint={hasExisting ? c("pandit.apply.bank.accountNumberKeep") : undefined} keyboardType="number-pad" maxLength={18} />
      <Field label={c("pandit.apply.bank.confirmAccountNumber")} value={v.confirmAccountNumber} onChangeText={(x) => set("confirmAccountNumber", x)} error={e("confirmAccountNumber")} required={!hasExisting} keyboardType="number-pad" maxLength={18} />
      <Field label={c("pandit.apply.bank.ifsc")} value={v.ifsc} onChangeText={(x) => set("ifsc", x.toUpperCase())} error={e("ifsc")} required hint={c("pandit.apply.bank.ifscHint")} maxLength={11} autoCapitalize="characters" />
      <Field label={c("pandit.apply.bank.bankName")} value={v.bankName} onChangeText={(x) => set("bankName", x)} autoCapitalize="sentences" />
      {error ? <Banner tone="error">{error}</Banner> : null}
      <BigButton label={nextLabel} busy={busy} onPress={() => void submit()} />
    </>
  );
}
