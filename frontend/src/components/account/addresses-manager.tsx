"use client";

import { MapPinIcon, PlusIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  identityApi,
  MAX_ADDRESSES,
  type Address,
  type AddressInput,
} from "@/lib/api/identity";
import { addressToForm, emptyAddressForm } from "@/lib/validation/address";
import { AddressForm } from "./address-form";
import {
  ErrorNotice,
  ListSkeleton,
  SuccessNotice,
  useIdentityErrorMessage,
} from "./feedback";
import { useResource } from "./use-resource";

type Mode = { kind: "list" } | { kind: "add" } | { kind: "edit"; address: Address };

/** Address book: list, add, edit, delete, set default (max 20). */
export function AddressesManager() {
  const t = useTranslations("account");
  /** Home / Office are stored as those English words; show them in the reader's language. */
  const labelText = (label: string) =>
    label === "Home"
      ? t("addresses.form.labelHome")
      : label === "Office"
        ? t("addresses.form.labelOffice")
        : label;
  const describe = useIdentityErrorMessage();
  const { state, reload, refresh } = useResource(identityApi.listAddresses);
  const [mode, setMode] = useState<Mode>({ kind: "list" });
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLElement | null>(null);

  const openForm = (next: Mode) => {
    opener.current = document.activeElement as HTMLElement | null;
    setNotice(null);
    setActionError(null);
    setConfirmId(null);
    setMode(next);
  };

  const closeForm = () => {
    setMode({ kind: "list" });
    // Return focus to whatever opened the form (or the Add button if that row is gone).
    requestAnimationFrame(() => {
      const target = opener.current;
      if (target && document.contains(target)) target.focus();
      else addButton.current?.focus();
    });
  };

  async function save(input: AddressInput) {
    if (mode.kind === "edit") {
      await identityApi.updateAddress(mode.address.id, input);
      setNotice(t("addresses.updated"));
    } else {
      await identityApi.createAddress(input);
      setNotice(t("addresses.created"));
    }
    await refresh().catch(() => undefined);
    closeForm();
  }

  async function mutate(id: string, run: () => Promise<unknown>, success: string) {
    setBusyId(id);
    setNotice(null);
    setActionError(null);
    try {
      await run();
      setConfirmId(null);
      await refresh().catch(() => undefined);
      setNotice(success);
    } catch (error) {
      setActionError(describe(error));
    } finally {
      setBusyId(null);
    }
  }

  if (state.status === "loading") {
    return <ListSkeleton label={t("common.loading")} />;
  }
  if (state.status === "error") {
    return (
      <ErrorNotice onRetry={reload} retryLabel={t("common.retry")}>
        {t("addresses.loadError")} {describe(state.error)}
      </ErrorNotice>
    );
  }

  const items = state.data;
  const atLimit = items.length >= MAX_ADDRESSES;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <p className="type-body text-ctx-body">
          {t("addresses.count", { count: items.length, max: MAX_ADDRESSES })}
        </p>
        {mode.kind === "list" ? (
          <Button
            ref={addButton}
            variant="primary-light"
            disabled={atLimit}
            onClick={() => openForm({ kind: "add" })}
          >
            <PlusIcon aria-hidden="true" className="size-5" />
            {t("addresses.add")}
          </Button>
        ) : null}
      </div>
      {atLimit && mode.kind === "list" ? (
        <p className="type-body-sm text-ctx-muted">
          {t("addresses.limitReached", { max: MAX_ADDRESSES })}
        </p>
      ) : null}

      <SuccessNotice message={notice} />
      {actionError ? <ErrorNotice>{actionError}</ErrorNotice> : null}

      {mode.kind === "add" ? (
        <AddressForm
          onGeocode={identityApi.geocode}
          onLookupPincode={identityApi.lookupPincode}
          mode="add"
          initial={emptyAddressForm(items.length === 0)}
          onSubmit={save}
          onCancel={closeForm}
        />
      ) : null}
      {mode.kind === "edit" ? (
        <AddressForm
          key={mode.address.id}
          onGeocode={identityApi.geocode}
          onLookupPincode={identityApi.lookupPincode}
          mode="edit"
          initial={addressToForm(mode.address)}
          onSubmit={save}
          onCancel={closeForm}
        />
      ) : null}

      {items.length === 0 && mode.kind === "list" ? (
        <Card variant="cream" className="flex flex-col items-center gap-3 text-center">
          <MapPinIcon aria-hidden="true" className="size-10 text-ctx-accent" />
          <h2 className="type-h3 text-ctx-heading">{t("addresses.emptyTitle")}</h2>
          <p className="max-w-md type-body text-ctx-body">{t("addresses.emptyBody")}</p>
        </Card>
      ) : null}

      {items.length > 0 ? (
        <ul aria-label={t("addresses.listLabel")} className="flex flex-col gap-4">
          {items.map((address) => {
            const busy = busyId === address.id;
            const confirming = confirmId === address.id;
            return (
              <li key={address.id}>
                <Card className="flex flex-col gap-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <h2 className="type-h3 text-ctx-heading">
                      {labelText(address.label)}
                    </h2>
                    <div className="flex flex-wrap gap-2">
                      {address.isDefault ? (
                        <Badge variant="gold">{t("addresses.default")}</Badge>
                      ) : null}
                      {address.latitude !== null && address.longitude !== null ? (
                        <Badge variant="neutral">
                          <MapPinIcon aria-hidden="true" />
                          {t("addresses.pinned")}
                        </Badge>
                      ) : null}
                    </div>
                  </div>
                  <address className="type-body text-ctx-body not-italic">
                    {address.line1}
                    {address.line2 ? <>, {address.line2}</> : null}
                    <br />
                    {address.city}, {address.state} {address.pincode}
                    {address.landmark ? (
                      <>
                        <br />
                        {t("addresses.nearLandmark", { landmark: address.landmark })}
                      </>
                    ) : null}
                  </address>

                  {confirming ? (
                    <div
                      role="group"
                      aria-label={t("addresses.actionsFor", {
                        label: labelText(address.label),
                      })}
                      className="flex flex-col gap-3 rounded-lg bg-error/10 p-4"
                    >
                      <p className="type-body-sm text-error-ink">
                        {t("addresses.deleteQuestion", {
                          label: labelText(address.label),
                        })}
                      </p>
                      <div className="flex flex-wrap gap-3">
                        <Button
                          size="sm"
                          variant="primary-light"
                          loading={busy}
                          loadingLabel={t("common.deleting")}
                          onClick={() =>
                            void mutate(
                              address.id,
                              () => identityApi.deleteAddress(address.id),
                              t("addresses.deleted"),
                            )
                          }
                        >
                          {t("addresses.deleteConfirm")}
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary-light"
                          autoFocus
                          disabled={busy}
                          onClick={() => setConfirmId(null)}
                        >
                          {t("addresses.deleteKeep")}
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        variant="secondary-light"
                        disabled={busy || mode.kind !== "list"}
                        aria-label={t("addresses.editLabel", {
                          label: labelText(address.label),
                        })}
                        onClick={() => openForm({ kind: "edit", address })}
                      >
                        {t("common.edit")}
                      </Button>
                      {!address.isDefault ? (
                        <Button
                          size="sm"
                          variant="secondary-light"
                          loading={busy}
                          loadingLabel={t("common.saving")}
                          disabled={mode.kind !== "list"}
                          aria-label={t("addresses.setDefaultLabel", {
                            label: labelText(address.label),
                          })}
                          onClick={() =>
                            void mutate(
                              address.id,
                              () =>
                                identityApi.updateAddress(address.id, {
                                  isDefault: true,
                                }),
                              t("addresses.defaultSet"),
                            )
                          }
                        >
                          {t("addresses.setDefault")}
                        </Button>
                      ) : null}
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busy || mode.kind !== "list"}
                        aria-label={t("addresses.deleteLabel", {
                          label: labelText(address.label),
                        })}
                        onClick={() => {
                          setNotice(null);
                          setActionError(null);
                          setConfirmId(address.id);
                        }}
                      >
                        {t("common.delete")}
                      </Button>
                    </div>
                  )}
                </Card>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}
