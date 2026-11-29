"use client";

import { useLocale, useTranslations } from "next-intl";
import { useCallback, useState, type FormEvent } from "react";
import { ErrorNotice, SuccessNotice } from "@/components/account/feedback";
import { useApiAction } from "@/components/pandit/use-api-action";
import { LoadBoundary } from "@/components/temple-portal/common";
import { useLoad } from "@/components/temple-portal/use-load";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input, Select } from "@/components/ui/field";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  adminTemplePortalApi as defaultApi,
  itemsOf,
  type AdminTemplePortalApi,
} from "@/lib/api/admin-temple-portal";
import { formatDateTimeIst } from "@/lib/bookings/time";
import { EMAIL_PATTERN } from "@/lib/hiring/application";
import {
  buildTempleLoginUrl,
  buildTempleShareText,
} from "@/lib/temple-portal/credentials";
import {
  PORTAL_ROLES,
  type AdminPortalUser,
  type IssuePortalUserInput,
  type PortalRole,
} from "@/lib/temple-portal/types";
import { CredentialsCard } from "./credentials-card";

export const MIN_PASSWORD = 10;
export const MAX_PASSWORD = 64;

type Api = Pick<AdminTemplePortalApi, "users">;

interface Shown {
  email: string | null;
  password: string;
  loginUrl: string;
  name: string | null;
}

/**
 * The one-time password dialog (issue and reset). The password lives ONLY in this component's
 * state while the dialog is open: closing unmounts the body, which drops it. While it is on screen
 * only the explicit "I have saved these" button closes it (outside click and Escape are blocked).
 */
function CredentialsSheet({
  open,
  onOpenChange,
  templeId,
  templeName,
  user,
  onChanged,
  api,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  templeId: string;
  templeName: string;
  /** Set: reset this user's password. Unset: issue a new login. */
  user: AdminPortalUser | null;
  onChanged: () => void;
  api: Api;
}) {
  const t = useTranslations("adminTemplePortal.credentials");
  const [locked, setLocked] = useState(false);
  return (
    <Sheet
      open={open}
      onOpenChange={(next) =>
        next ? onOpenChange(true) : !locked && onOpenChange(false)
      }
    >
      <SheetContent
        className="overflow-y-auto sm:max-w-lg"
        closeLabel={t("close")}
        showCloseButton={!locked}
        onInteractOutside={(e) => locked && e.preventDefault()}
        onEscapeKeyDown={(e) => locked && e.preventDefault()}
      >
        {open ? (
          <SheetBody
            templeId={templeId}
            templeName={templeName}
            user={user}
            api={api}
            onChanged={onChanged}
            onLock={setLocked}
            onClose={() => {
              setLocked(false);
              onOpenChange(false);
            }}
          />
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

function SheetBody({
  templeId,
  templeName,
  user,
  api,
  onChanged,
  onLock,
  onClose,
}: {
  templeId: string;
  templeName: string;
  user: AdminPortalUser | null;
  api: Api;
  onChanged: () => void;
  onLock: (locked: boolean) => void;
  onClose: () => void;
}) {
  const t = useTranslations("adminTemplePortal.credentials");
  const locale = useLocale();
  const { busy, error, run } = useApiAction();
  const [shown, setShown] = useState<Shown | null>(null);

  const [email, setEmail] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [role, setRole] = useState<PortalRole>("manager");
  const [generate, setGenerate] = useState(true);
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<{
    email?: string;
    name?: string;
    password?: string;
  }>({});

  const loginUrl = (fromApi?: string) =>
    fromApi || buildTempleLoginUrl(window.location.origin, locale);

  async function issue(event: FormEvent) {
    event.preventDefault();
    const found: typeof errors = {};
    if (!EMAIL_PATTERN.test(email.trim())) found.email = t("errors.email");
    if (displayName.trim().length < 2) found.name = t("errors.name");
    if (!generate && (password.length < MIN_PASSWORD || password.length > MAX_PASSWORD))
      found.password = t("errors.password", { min: MIN_PASSWORD, max: MAX_PASSWORD });
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    const input: IssuePortalUserInput = {
      loginEmail: email.trim(),
      displayName: displayName.trim(),
      portalRole: role,
      ...(generate ? {} : { temporaryPassword: password }),
    };
    const r = await run(() => api.users.issue(templeId, input));
    if (r.ok) {
      setPassword("");
      setShown({
        email: r.value.loginEmail,
        password: r.value.temporaryPassword,
        loginUrl: loginUrl(r.value.loginUrl),
        name: input.displayName,
      });
      onLock(true);
      onChanged();
    }
  }

  async function reset() {
    if (!user) return;
    const r = await run(() => api.users.resetPassword(templeId, user.userId));
    if (r.ok) {
      setShown({
        email: null,
        password: r.value.temporaryPassword,
        loginUrl: loginUrl(r.value.loginUrl),
        name: user.displayName,
      });
      onLock(true);
      onChanged();
    }
  }

  if (shown) {
    return (
      <div className="flex flex-col gap-4 p-4">
        <SheetHeader className="p-0 pr-10">
          <SheetTitle>{user ? t("resetDoneTitle") : t("issueDoneTitle")}</SheetTitle>
          <SheetDescription>{t("doneBody")}</SheetDescription>
        </SheetHeader>
        <CredentialsCard
          name={shown.name}
          loginEmail={shown.email}
          temporaryPassword={shown.password}
          loginUrl={shown.loginUrl}
          defaultLocale={locale === "hi" ? "hi" : "en"}
          buildText={(input) => buildTempleShareText({ ...input, templeName })}
        />
        <Button type="button" onClick={onClose}>
          {t("saved")}
        </Button>
      </div>
    );
  }

  if (user) {
    return (
      <div className="flex flex-col gap-5 p-4">
        <SheetHeader className="p-0 pr-10">
          <SheetTitle>{t("resetTitle")}</SheetTitle>
          <SheetDescription>
            {t("resetBody", { name: user.displayName ?? "—" })}
          </SheetDescription>
        </SheetHeader>
        {error ? <ErrorNotice>{error}</ErrorNotice> : null}
        <div className="flex flex-wrap gap-3">
          <Button type="button" disabled={busy} onClick={() => void reset()}>
            {busy ? t("working") : t("resetConfirm")}
          </Button>
          <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>
            {t("cancel")}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <form noValidate onSubmit={issue} className="flex flex-col gap-5 p-4">
      <SheetHeader className="p-0 pr-10">
        <SheetTitle>{t("issueTitle")}</SheetTitle>
        <SheetDescription>{t("issueBody", { temple: templeName })}</SheetDescription>
      </SheetHeader>
      <Field
        label={t("loginEmail")}
        required
        error={errors.email}
        hint={t("loginEmailHint")}
      >
        {(f) => (
          <Input
            {...f}
            type="email"
            inputMode="email"
            autoComplete="off"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        )}
      </Field>
      <Field label={t("displayName")} required error={errors.name}>
        {(f) => (
          <Input
            {...f}
            autoComplete="off"
            maxLength={80}
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
          />
        )}
      </Field>
      <Field label={t("role")} hint={t(`roleHint.${role}`)}>
        {(f) => (
          <Select
            {...f}
            value={role}
            onChange={(e) => setRole(e.target.value as PortalRole)}
          >
            {PORTAL_ROLES.map((r) => (
              <option key={r} value={r}>
                {t(`roleName.${r}`)}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <label className="flex items-start gap-3">
        <input
          type="checkbox"
          className="mt-1 size-5 shrink-0 accent-[var(--gold,#c9a227)]"
          checked={generate}
          onChange={(e) => setGenerate(e.target.checked)}
        />
        <span className="type-body-sm text-ctx-body">{t("generate")}</span>
      </label>
      {!generate ? (
        <Field
          label={t("password")}
          required
          error={errors.password}
          hint={t("passwordHint", { min: MIN_PASSWORD, max: MAX_PASSWORD })}
        >
          {(f) => (
            <Input
              {...f}
              type="text"
              autoComplete="off"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          )}
        </Field>
      ) : null}
      <p className="rounded-lg border border-warning/50 bg-warning/10 p-3 type-body-sm text-warning-ink">
        {t("onceWarning")}
      </p>
      {error ? <ErrorNotice>{error}</ErrorNotice> : null}
      <div className="flex flex-wrap gap-3">
        <Button type="submit" disabled={busy}>
          {busy ? t("creating") : t("issue")}
        </Button>
        <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>
          {t("cancel")}
        </Button>
      </div>
    </form>
  );
}

function UserRow({
  user,
  templeId,
  api,
  onChanged,
  onReset,
}: {
  user: AdminPortalUser;
  templeId: string;
  api: Api;
  onChanged: () => void;
  onReset: (user: AdminPortalUser) => void;
}) {
  const t = useTranslations("adminTemplePortal.users");
  const locale = useLocale();
  const { busy, error, run } = useApiAction();
  const [role, setRole] = useState<PortalRole>(user.portalRole);
  const [notice, setNotice] = useState<string | null>(null);
  const active = user.status === "active";

  async function toggle() {
    const r = await run(() =>
      active
        ? api.users.disable(templeId, user.userId)
        : api.users.enable(templeId, user.userId),
    );
    if (r.ok) {
      setNotice(active ? t("disabled") : t("enabled"));
      onChanged();
    }
  }
  async function saveRole() {
    const r = await run(() =>
      api.users.update(templeId, user.userId, { portalRole: role }),
    );
    if (r.ok) {
      setNotice(t("roleSaved"));
      onChanged();
    }
  }

  return (
    <Card className="flex flex-col gap-3" data-testid={`portal-user-${user.userId}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="type-h3 [overflow-wrap:anywhere] text-ctx-heading">
            {user.displayName ?? "—"}
          </h3>
          <p className="type-body-sm [overflow-wrap:anywhere] text-ctx-muted">
            {user.loginEmail ?? "—"}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Badge variant="neutral">{t(`roleName.${user.portalRole}`)}</Badge>
          <Badge variant={active ? "success" : "error"}>
            {active ? t("statusActive") : t("statusDisabled")}
          </Badge>
          {user.mustChangePassword ? (
            <Badge variant="warning">{t("mustChange")}</Badge>
          ) : null}
        </div>
      </div>
      <p className="type-body-sm text-ctx-muted">
        {user.lastSeenAt
          ? t("lastSeen", { when: formatDateTimeIst(user.lastSeenAt, locale) })
          : t("neverSeen")}
      </p>
      <SuccessNotice message={notice} />
      <div className="grid items-end gap-3 sm:grid-cols-[minmax(0,14rem)_auto]">
        <Field label={t("changeRole")}>
          {(f) => (
            <Select
              {...f}
              value={role}
              onChange={(e) => setRole(e.target.value as PortalRole)}
            >
              {PORTAL_ROLES.map((r) => (
                <option key={r} value={r}>
                  {t(`roleName.${r}`)}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <div>
          <Button
            type="button"
            size="sm"
            variant="secondary-light"
            disabled={busy || role === user.portalRole}
            onClick={() => void saveRole()}
          >
            {t("saveRole")}
          </Button>
        </div>
      </div>
      <div className="flex flex-wrap gap-3">
        <Button
          type="button"
          size="sm"
          variant="secondary-light"
          disabled={busy || !active}
          onClick={() => onReset(user)}
        >
          {t("reset")}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={busy}
          onClick={() => void toggle()}
        >
          {active ? t("disable") : t("enable")}
        </Button>
      </div>
      {error ? <ErrorNotice>{error}</ErrorNotice> : null}
    </Card>
  );
}

/**
 * "Portal access" on the admin temple page: the logins issued to this temple, issue new
 * credentials, reset a password, disable or enable, change a role. Credentials are shown once
 * (CredentialsSheet) and never kept after the dialog closes.
 */
export function TemplePortalAccess({
  templeId,
  templeName,
  api = defaultApi,
}: {
  templeId: string;
  templeName: string;
  api?: Api;
}) {
  const t = useTranslations("adminTemplePortal.access");
  const load = useCallback(
    async () => itemsOf(await api.users.list(templeId)),
    [api, templeId],
  );
  const { state, reload, refresh } = useLoad(load);
  const [issuing, setIssuing] = useState(false);
  const [resetting, setResetting] = useState<AdminPortalUser | null>(null);
  const refreshQuietly = () => void refresh().catch(() => undefined);

  return (
    <section
      aria-labelledby="portal-access"
      className="flex flex-col gap-4"
      data-testid="portal-access"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-2xl">
          <h2 id="portal-access" className="type-h2 text-ctx-heading">
            {t("title")}
          </h2>
          <p className="mt-2 type-body-sm text-ctx-muted">{t("lead")}</p>
        </div>
        <Button variant="primary-light" onClick={() => setIssuing(true)}>
          {t("issue")}
        </Button>
      </div>
      <LoadBoundary state={state} onRetry={reload}>
        {(users) =>
          users.length === 0 ? (
            <Card variant="cream">
              <p className="type-body text-ctx-body">{t("empty")}</p>
            </Card>
          ) : (
            <ul className="grid gap-4 lg:grid-cols-2">
              {users.map((u) => (
                <li key={u.userId} className="min-w-0">
                  <UserRow
                    user={u}
                    templeId={templeId}
                    api={api}
                    onChanged={refreshQuietly}
                    onReset={setResetting}
                  />
                </li>
              ))}
            </ul>
          )
        }
      </LoadBoundary>
      <CredentialsSheet
        open={issuing}
        onOpenChange={setIssuing}
        templeId={templeId}
        templeName={templeName}
        user={null}
        api={api}
        onChanged={refreshQuietly}
      />
      <CredentialsSheet
        open={resetting !== null}
        onOpenChange={(o) => !o && setResetting(null)}
        templeId={templeId}
        templeName={templeName}
        user={resetting}
        api={api}
        onChanged={refreshQuietly}
      />
    </section>
  );
}
