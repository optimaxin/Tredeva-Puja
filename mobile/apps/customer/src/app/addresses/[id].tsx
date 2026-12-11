import { useLocalSearchParams, useRouter } from "expo-router";
import { AddressForm } from "../../components/address-form";
import { ErrorState, Loading, Screen } from "../../components/ui";
import { ScreenTitle, useAccountApi, useTA } from "../../hooks/use-account";
import { errorMessage, useQuery } from "../../hooks/use-customer";
import { addressToForm } from "../../lib/validation-account";

/** Edit one address (PATCH /me/addresses/:id). */
export default function EditAddress() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const api = useAccountApi();
  const router = useRouter();
  const { t } = useTA();
  const list = useQuery(() => api.addresses.list(), [api]);
  const title = <ScreenTitle title={t("account.addresses.form.editTitle")} />;
  if (list.loading && !list.data) return <Screen>{title}<Loading /></Screen>;
  const address = list.data?.find((a) => a.id === String(id));
  if (!address) return <Screen>{title}<ErrorState message={list.error ? `${t("account.addresses.loadError")} ${errorMessage(t, list.error)}` : t("identityErrors.ADDRESS_NOT_FOUND")} onRetry={list.reload} /></Screen>;
  return (
    <Screen>
      {title}
      <AddressForm
        mode="edit"
        initial={addressToForm(address)}
        onSubmit={async (input) => { await api.addresses.update(address.id, input); router.back(); }}
        onCancel={() => router.back()}
      />
    </Screen>
  );
}
