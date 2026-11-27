"use client";

import { PlusIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useCallback, useState } from "react";
import { AddressForm } from "@/components/account/address-form";
import {
  ErrorNotice,
  ListSkeleton,
  useIdentityErrorMessage,
} from "@/components/account/feedback";
import { useResource } from "@/components/account/use-resource";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { identityApi, type Address, type AddressInput } from "@/lib/api/identity";
import { emptyAddressForm } from "@/lib/validation/address";
import { ChoiceCard } from "./choice-card";

/**
 * Step 2 (offline only): choose a saved address or add one with the same form as the address
 * book. A newly saved address is selected at once.
 */
export function StepAddress({
  selectedId,
  onSelect,
}: {
  selectedId: string | null;
  onSelect: (id: string, address: Address) => void;
}) {
  const t = useTranslations("booking.flow.address");
  const ta = useTranslations("account.addresses");
  const describe = useIdentityErrorMessage();
  const load = useCallback(() => identityApi.listAddresses(), []);
  const { state, reload, refresh } = useResource<Address[]>(load);
  const [adding, setAdding] = useState(false);

  async function save(input: AddressInput) {
    const created = await identityApi.createAddress(input);
    await refresh().catch(() => undefined);
    onSelect(created.id, created);
    setAdding(false);
  }

  if (state.status === "loading") return <ListSkeleton label={t("loading")} />;
  if (state.status === "error") {
    return (
      <ErrorNotice onRetry={reload} retryLabel={t("retry")}>
        {t("loadError")} {describe(state.error)}
      </ErrorNotice>
    );
  }
  const items = state.data;
  const label = (a: Address) =>
    a.label === "Home"
      ? ta("form.labelHome")
      : a.label === "Office"
        ? ta("form.labelOffice")
        : a.label;

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h2 className="type-h2 text-ctx-heading">{t("title")}</h2>
        <p className="mt-2 type-body text-ctx-body">{t("lead")}</p>
      </div>

      {items.length === 0 && !adding ? (
        <Card variant="cream" className="type-body text-ctx-body">
          {t("empty")}
        </Card>
      ) : null}

      {items.length > 0 ? (
        <fieldset className="flex flex-col gap-3">
          <legend className="sr-only">{t("pickLabel")}</legend>
          {items.map((a) => (
            <ChoiceCard
              key={a.id}
              name="address"
              value={a.id}
              checked={selectedId === a.id}
              onChange={(id) => onSelect(id, a)}
              title={label(a)}
            >
              {a.line1}
              {a.line2 ? `, ${a.line2}` : ""}, {a.city}, {a.state} {a.pincode}
            </ChoiceCard>
          ))}
        </fieldset>
      ) : null}

      {adding ? (
        <AddressForm
          mode="add"
          initial={emptyAddressForm(items.length === 0)}
          onSubmit={save}
          onCancel={() => setAdding(false)}
          onGeocode={identityApi.geocode}
          onLookupPincode={identityApi.lookupPincode}
        />
      ) : (
        <Button variant="secondary-light" onClick={() => setAdding(true)}>
          <PlusIcon aria-hidden="true" className="size-5" />
          {t("add")}
        </Button>
      )}
    </div>
  );
}
