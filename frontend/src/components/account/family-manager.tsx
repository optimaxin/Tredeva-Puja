"use client";

import { PlusIcon, UsersIcon } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  identityApi,
  MAX_FAMILY_MEMBERS,
  type FamilyMember,
  type FamilyMemberInput,
} from "@/lib/api/identity";
import { emptyFamilyForm, familyToForm } from "@/lib/validation/family";
import {
  ErrorNotice,
  ListSkeleton,
  SuccessNotice,
  useIdentityErrorMessage,
} from "./feedback";
import { FamilyForm } from "./family-form";
import { useResource } from "./use-resource";

type Mode = { kind: "list" } | { kind: "add" } | { kind: "edit"; member: FamilyMember };

/** Family members: list, add, edit, delete (max 30). */
export function FamilyManager() {
  const t = useTranslations("account");
  const format = useFormatter();
  const describe = useIdentityErrorMessage();
  const { state, reload, refresh } = useResource(identityApi.listFamilyMembers);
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
    requestAnimationFrame(() => {
      const target = opener.current;
      if (target && document.contains(target)) target.focus();
      else addButton.current?.focus();
    });
  };

  async function save(input: FamilyMemberInput) {
    if (mode.kind === "edit") {
      await identityApi.updateFamilyMember(mode.member.id, input);
      setNotice(t("family.updated"));
    } else {
      await identityApi.createFamilyMember(input);
      setNotice(t("family.created"));
    }
    await refresh().catch(() => undefined);
    closeForm();
  }

  async function remove(id: string) {
    setBusyId(id);
    setNotice(null);
    setActionError(null);
    try {
      await identityApi.deleteFamilyMember(id);
      setConfirmId(null);
      await refresh().catch(() => undefined);
      setNotice(t("family.deleted"));
    } catch (error) {
      setActionError(describe(error));
    } finally {
      setBusyId(null);
    }
  }

  if (state.status === "loading") return <ListSkeleton label={t("common.loading")} />;
  if (state.status === "error") {
    return (
      <ErrorNotice onRetry={reload} retryLabel={t("common.retry")}>
        {t("family.loadError")} {describe(state.error)}
      </ErrorNotice>
    );
  }

  const items = state.data;
  const atLimit = items.length >= MAX_FAMILY_MEMBERS;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <p className="type-body text-ctx-body">
          {t("family.count", { count: items.length, max: MAX_FAMILY_MEMBERS })}
        </p>
        {mode.kind === "list" ? (
          <Button
            ref={addButton}
            variant="primary-light"
            disabled={atLimit}
            onClick={() => openForm({ kind: "add" })}
          >
            <PlusIcon aria-hidden="true" className="size-5" />
            {t("family.add")}
          </Button>
        ) : null}
      </div>
      {atLimit && mode.kind === "list" ? (
        <p className="type-body-sm text-ctx-muted">
          {t("family.limitReached", { max: MAX_FAMILY_MEMBERS })}
        </p>
      ) : null}

      <SuccessNotice message={notice} />
      {actionError ? <ErrorNotice>{actionError}</ErrorNotice> : null}

      {mode.kind === "add" ? (
        <FamilyForm
          mode="add"
          initial={emptyFamilyForm()}
          onSubmit={save}
          onCancel={closeForm}
        />
      ) : null}
      {mode.kind === "edit" ? (
        <FamilyForm
          key={mode.member.id}
          mode="edit"
          initial={familyToForm(mode.member)}
          onSubmit={save}
          onCancel={closeForm}
        />
      ) : null}

      {items.length === 0 && mode.kind === "list" ? (
        <Card variant="cream" className="flex flex-col items-center gap-3 text-center">
          <UsersIcon aria-hidden="true" className="size-10 text-ctx-accent" />
          <h2 className="type-h3 text-ctx-heading">{t("family.emptyTitle")}</h2>
          <p className="max-w-md type-body text-ctx-body">{t("family.emptyBody")}</p>
        </Card>
      ) : null}

      {items.length > 0 ? (
        <ul aria-label={t("family.listLabel")} className="flex flex-col gap-4">
          {items.map((member) => {
            const busy = busyId === member.id;
            const confirming = confirmId === member.id;
            return (
              <li key={member.id}>
                <Card className="flex flex-col gap-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <h2 className="type-h3 text-ctx-heading">{member.name}</h2>
                    <Badge variant="gold">
                      {t(`family.relations.${member.relation}`)}
                    </Badge>
                  </div>
                  <ul className="flex flex-col gap-1 type-body text-ctx-body">
                    {member.gotra ? (
                      <li>{t("family.gotra", { value: member.gotra })}</li>
                    ) : null}
                    {member.nakshatra ? (
                      <li>{t("family.nakshatra", { value: member.nakshatra })}</li>
                    ) : null}
                    {member.dateOfBirth ? (
                      <li>
                        {t("family.dateOfBirth", {
                          value: format.dateTime(
                            new Date(`${member.dateOfBirth}T00:00:00Z`),
                            {
                              dateStyle: "long",
                              timeZone: "UTC",
                            },
                          ),
                        })}
                      </li>
                    ) : null}
                  </ul>

                  {confirming ? (
                    <div
                      role="group"
                      className="flex flex-col gap-3 rounded-lg bg-error/10 p-4"
                    >
                      <p className="type-body-sm text-error-ink">
                        {t("family.deleteQuestion", { name: member.name })}
                      </p>
                      <div className="flex flex-wrap gap-3">
                        <Button
                          size="sm"
                          variant="primary-light"
                          loading={busy}
                          loadingLabel={t("common.deleting")}
                          onClick={() => void remove(member.id)}
                        >
                          {t("family.deleteConfirm")}
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary-light"
                          autoFocus
                          disabled={busy}
                          onClick={() => setConfirmId(null)}
                        >
                          {t("family.deleteKeep")}
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        variant="secondary-light"
                        disabled={busy || mode.kind !== "list"}
                        aria-label={t("family.editLabel", { name: member.name })}
                        onClick={() => openForm({ kind: "edit", member })}
                      >
                        {t("common.edit")}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busy || mode.kind !== "list"}
                        aria-label={t("family.deleteLabel", { name: member.name })}
                        onClick={() => {
                          setNotice(null);
                          setActionError(null);
                          setConfirmId(member.id);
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
