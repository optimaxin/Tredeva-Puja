import { useRouter } from "expo-router";
import { useState } from "react";
import { Body, Button, ErrorState, Field, Screen } from "../../components/ui";
import { errorMessage, useApi, useT } from "../../hooks/use-customer";

const PIN = /^[1-9][0-9]{5}$/;

export default function NewAddress() {
  const api = useApi();
  const router = useRouter();
  const { t } = useT();
  const [f, setF] = useState({ label: "", line1: "", city: "", state: "", pincode: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const set = (k: keyof typeof f) => (v: string) => setF((s) => ({ ...s, [k]: v }));
  const valid = f.label.trim() && f.line1.trim() && f.city.trim() && f.state.trim() && PIN.test(f.pincode);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const base = { line1: f.line1.trim(), line2: null, landmark: null, city: f.city.trim(), state: f.state.trim(), pincode: f.pincode };
      // Best effort: a pin makes slot availability and travel pricing accurate; the address still saves without one.
      const geo = await api.addresses.geocode(base).catch(() => null);
      await api.addresses.create({
        ...base,
        label: f.label.trim(),
        latitude: geo?.found ? geo.latitude : null,
        longitude: geo?.found ? geo.longitude : null,
      });
      router.back();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      <Field label={t("m.book.label")} value={f.label} onChangeText={set("label")} />
      <Field label={t("m.book.line1")} value={f.line1} onChangeText={set("line1")} autoComplete="street-address" />
      <Field label={t("m.book.city")} value={f.city} onChangeText={set("city")} />
      <Field label={t("m.book.state")} value={f.state} onChangeText={set("state")} />
      <Field label={t("m.book.pincode")} value={f.pincode} onChangeText={set("pincode")} keyboardType="number-pad" maxLength={6} />
      {f.pincode.length === 6 && !PIN.test(f.pincode) ? <Body small>{t("identityErrors.PINCODE_NOT_FOUND")}</Body> : null}
      {error ? <ErrorState message={errorMessage(t, error)} /> : null}
      <Button title={busy ? t("m.book.addressSaving") : t("account.common.save")} busy={busy} disabled={!valid} onPress={() => void save()} />
    </Screen>
  );
}
