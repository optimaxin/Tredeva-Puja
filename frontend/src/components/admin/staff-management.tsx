"use client";

import { PencilIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  ErrorNotice,
  ListSkeleton,
  SuccessNotice,
  useIdentityErrorMessage,
} from "@/components/account/feedback";
import { formatDateTime } from "@/components/pandit/format";
import { useApiAction } from "@/components/pandit/use-api-action";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/field";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { adminStaffApi, type StaffMember } from "@/lib/api/admin-staff";
import { isIdentityApiError } from "@/lib/api/identity";
import {
  samePermissions,
  validateStaffForm,
  type StaffFormErrors,
} from "@/lib/admin/staff-form";
import { permissionMessageKey, type Permission } from "@/lib/permissions";
import { PermissionChecklist } from "./permission-checklist";

type Editing = { mode: "add" } | { mode: "edit"; member: StaffMember } | null;

/** /admin/staff: who is on the team and which features each person can use. */
export function StaffManagement() {
  const t = useTranslations("admin.staff");
  const locale = useLocale();
  const describe = useIdentityErrorMessage();
  const [rows, setRows] = useState<StaffMember[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState<unknown>(null);
  const [attempt, setAttempt] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [editing, setEditing] = useState<Editing>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);
  const remove = useApiAction();

  useEffect(() => {
    let cancelled = false;
    adminStaffApi.list({ limit: 50 }).then(
      (page) => {
        if (cancelled) return;
        setRows(page.items);
        setCursor(page.nextCursor);
        setStatus("ready");
      },
      (e: unknown) => {
        if (cancelled) return;
        setError(e);
        setStatus("error");
      },
    );
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  const retry = () => {
    setStatus("loading");
    setAttempt((n) => n + 1);
  };

  async function loadMore() {
    if (!cursor) return;
    setLoadingMore(true);
    try {
      const page = await adminStaffApi.list({ cursor, limit: 50 });
      setRows((r) => [...r, ...page.items]);
      setCursor(page.nextCursor);
    } catch (e) {
      setError(e);
    } finally {
      setLoadingMore(false);
    }
  }

  const nameOf = (m: StaffMember) => m.displayName ?? m.email ?? t("unnamed");

  const onSaved = useCallback(
    (member: StaffMember, mode: "add" | "edit") => {
      setRows((r) =>
        mode === "add"
          ? [member, ...r.filter((x) => x.userId !== member.userId)]
          : r.map((x) => (x.userId === member.userId ? member : x)),
      );
      setNotice(
        t(mode === "add" ? "added" : "updated", {
          name: member.displayName ?? member.email ?? t("unnamed"),
        }),
      );
      setEditing(null);
    },
    [t],
  );

  async function doRemove(member: StaffMember) {
    const r = await remove.run(() => adminStaffApi.remove(member.userId));
    if (r.ok) {
      setRows((list) => list.filter((x) => x.userId !== member.userId));
      setConfirmRemove(null);
      setNotice(t("removed", { name: nameOf(member) }));
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="type-h1 text-ctx-heading">{t("title")}</h1>
          <p className="mt-3 max-w-2xl type-lead text-ctx-body">{t("lead")}</p>
        </div>
        <Button
          onClick={() => {
            setNotice(null);
            setEditing({ mode: "add" });
          }}
        >
          <PlusIcon aria-hidden="true" className="size-4" />
          {t("add")}
        </Button>
      </header>

      <SuccessNotice message={notice} />

      {status === "loading" ? (
        <ListSkeleton rows={3} label={t("loading")} />
      ) : status === "error" ? (
        <ErrorNotice onRetry={retry} retryLabel={t("retry")}>
          {describe(error)}
        </ErrorNotice>
      ) : rows.length === 0 ? (
        <Card>
          <p className="type-body text-ctx-body">{t("empty")}</p>
        </Card>
      ) : (
        <ul className="flex flex-col gap-4" aria-label={t("listLabel")}>
          {rows.map((member) => (
            <li key={member.userId}>
              <Card
                className="flex flex-col gap-4"
                data-testid={`staff-${member.userId}`}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="type-h4 text-ctx-heading">{nameOf(member)}</p>
                    {member.email && member.displayName ? (
                      <p className="type-body-sm text-ctx-muted">{member.email}</p>
                    ) : null}
                    <p className="type-body-sm text-ctx-muted">
                      {t("since", { date: formatDateTime(member.createdAt, locale) })}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant="secondary-light"
                      onClick={() => {
                        setNotice(null);
                        setEditing({ mode: "edit", member });
                      }}
                    >
                      <PencilIcon aria-hidden="true" className="size-4" />
                      {t("edit")}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        remove.setError(null);
                        setConfirmRemove(member.userId);
                      }}
                    >
                      <Trash2Icon aria-hidden="true" className="size-4" />
                      {t("remove")}
                    </Button>
                  </div>
                </div>
                <FeatureChips permissions={member.permissions} />
                {confirmRemove === member.userId ? (
                  <div
                    role="alertdialog"
                    aria-label={t("removeTitle", { name: nameOf(member) })}
                    className="flex flex-col gap-3 rounded-lg border border-error/30 bg-error/10 p-4"
                  >
                    <p className="type-label text-ctx-heading">
                      {t("removeTitle", { name: nameOf(member) })}
                    </p>
                    <p className="type-body-sm text-ctx-body">{t("removeBody")}</p>
                    {remove.error ? <ErrorNotice>{remove.error}</ErrorNotice> : null}
                    <div className="flex flex-wrap gap-3">
                      <Button
                        size="sm"
                        disabled={remove.busy}
                        onClick={() => void doRemove(member)}
                      >
                        {remove.busy ? t("removing") : t("confirmRemove")}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={remove.busy}
                        onClick={() => setConfirmRemove(null)}
                      >
                        {t("cancel")}
                      </Button>
                    </div>
                  </div>
                ) : null}
              </Card>
            </li>
          ))}
        </ul>
      )}

      {cursor ? (
        <div>
          <Button
            variant="secondary-light"
            disabled={loadingMore}
            onClick={() => void loadMore()}
          >
            {loadingMore ? t("loading") : t("loadMore")}
          </Button>
        </div>
      ) : null}

      <StaffSheet editing={editing} onClose={() => setEditing(null)} onSaved={onSaved} />
    </div>
  );
}

/** The features a member has, as chips (or a quiet "none yet"). */
export function FeatureChips({ permissions }: { permissions: readonly Permission[] }) {
  const t = useTranslations("admin.staff");
  const labels = useTranslations("permissions.items");
  if (permissions.length === 0) {
    return <p className="type-body-sm text-ctx-muted">{t("noFeatures")}</p>;
  }
  return (
    <ul className="flex flex-wrap gap-2" aria-label={t("features")}>
      {permissions.map((p) => (
        <li key={p}>
          <Badge variant="gold">
            {labels(`${permissionMessageKey(p)}.label` as "pandits_view.label")}
          </Badge>
        </li>
      ))}
    </ul>
  );
}

function StaffSheet({
  editing,
  onClose,
  onSaved,
}: {
  editing: Editing;
  onClose: () => void;
  onSaved: (member: StaffMember, mode: "add" | "edit") => void;
}) {
  const t = useTranslations("admin.staff");
  return (
    <Sheet open={editing !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="overflow-y-auto sm:max-w-lg" closeLabel={t("close")}>
        {editing ? (
          <StaffForm
            // A fresh form (and state) for every open.
            key={editing.mode === "add" ? "add" : editing.member.userId}
            editing={editing}
            onCancel={onClose}
            onSaved={onSaved}
          />
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

function StaffForm({
  editing,
  onCancel,
  onSaved,
}: {
  editing: NonNullable<Editing>;
  onCancel: () => void;
  onSaved: (member: StaffMember, mode: "add" | "edit") => void;
}) {
  const t = useTranslations("admin.staff");
  const action = useApiAction();
  const initial = editing.mode === "edit" ? editing.member.permissions : [];
  const [email, setEmail] = useState("");
  const [permissions, setPermissions] = useState<Permission[]>([...initial]);
  const [errors, setErrors] = useState<StaffFormErrors>({});
  const [apiProblem, setApiProblem] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const found = validateStaffForm({ email, permissions }, editing.mode);
    setErrors(found);
    setApiProblem(null);
    if (Object.keys(found).length > 0) return;
    if (editing.mode === "edit" && samePermissions(permissions, initial)) {
      onCancel();
      return;
    }
    const r = await action.run(() =>
      editing.mode === "add"
        ? adminStaffApi.create({ email, permissions })
        : adminStaffApi.setPermissions(editing.member.userId, permissions),
    );
    if (r.ok) {
      onSaved(r.value, editing.mode);
      return;
    }
    // The three "add" problems have their own wording; the rest use the shared messages.
    if (isIdentityApiError(r.error)) {
      if (r.error.code === "USER_NOT_FOUND") setApiProblem(t("errors.userNotFound"));
      else if (r.error.code === "ALREADY_STAFF") setApiProblem(t("errors.alreadyStaff"));
      else if (r.error.code === "ALREADY_ADMIN") setApiProblem(t("errors.alreadyAdmin"));
      else setSaveError(action.error);
    } else {
      setSaveError(action.error);
    }
  }

  const errorText = (key: keyof StaffFormErrors) =>
    errors[key]
      ? t(`errors.${key}.${errors[key]}` as "errors.email.required")
      : undefined;

  return (
    <form noValidate onSubmit={submit} className="flex flex-1 flex-col gap-5 p-4">
      <SheetHeader className="p-0 pr-10">
        <SheetTitle>
          {editing.mode === "add"
            ? t("sheetAddTitle")
            : t("sheetEditTitle", {
                name: editing.member.displayName ?? editing.member.email ?? t("unnamed"),
              })}
        </SheetTitle>
        <SheetDescription>
          {editing.mode === "add" ? t("sheetAddLead") : t("sheetEditLead")}
        </SheetDescription>
      </SheetHeader>

      {editing.mode === "add" ? (
        <Field
          label={t("email")}
          required
          error={errorText("email")}
          hint={t("emailHint")}
        >
          {(p) => (
            <Input
              {...p}
              type="email"
              inputMode="email"
              autoComplete="off"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          )}
        </Field>
      ) : null}

      <PermissionChecklist
        legend={t("features")}
        value={permissions}
        onChange={setPermissions}
        disabled={action.busy}
      />
      {errorText("permissions") ? (
        <p role="alert" className="type-body-sm text-ctx-error">
          {errorText("permissions")}
        </p>
      ) : null}

      {apiProblem ? <ErrorNotice>{apiProblem}</ErrorNotice> : null}
      {saveError ? <ErrorNotice>{saveError}</ErrorNotice> : null}

      <div className="mt-auto flex flex-wrap gap-3">
        <Button type="submit" disabled={action.busy}>
          {action.busy
            ? t("saving")
            : editing.mode === "add"
              ? t("addSubmit")
              : t("save")}
        </Button>
        <Button type="button" variant="ghost" disabled={action.busy} onClick={onCancel}>
          {t("cancel")}
        </Button>
      </div>
    </form>
  );
}
