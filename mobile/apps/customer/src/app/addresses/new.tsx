import { useRouter } from "expo-router";
import { AddressForm } from "../../components/address-form";
import { ErrorState, Loading, Screen } from "../../components/ui";
import { ScreenTitle, useAccountApi, useTA } from "../../hooks/use-account";
import { errorMessage, useQuery } from "../../hooks/use-customer";
import { emptyAddressForm } from "../../lib/validation-account";

/** Add an address (also reached from the booking flow). The first address becomes the default, as on the web. */
export default function NewAddress() {
  const api = useAccountApi();
  const router = useRouter();
  const { t } = useTA();
  const list = useQuery(() => api.addresses.list(), [api]);
  if (list.loading && !list.data) return <Screen><ScreenTitle title={t("account.addresses.form.addTitle")} /><Loading /></Screen>;
  if (!list.data) return <Screen><ScreenTitle title={t("account.addresses.form.addTitle")} /><ErrorState message={`${t("account.addresses.loadError")} ${errorMessage(t, list.error)}`} onRetry={list.reload} /></Screen>;
  return (
    <Screen>
      <ScreenTitle title={t("account.addresses.form.addTitle")} />
      <AddressForm
        mode="add"
        initial={emptyAddressForm(list.data.length === 0)}
        onSubmit={async (input) => { await api.addresses.create(input); router.back(); }}
        onCancel={() => router.back()}
      />
    </Screen>
  );
}
