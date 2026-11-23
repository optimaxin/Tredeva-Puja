"use client";

import { PlusIcon, Trash2Icon } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import {
  ErrorNotice,
  ListSkeleton,
  SuccessNotice,
  useIdentityErrorMessage,
} from "@/components/account/feedback";
import { useResource } from "@/components/account/use-resource";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input, Select } from "@/components/ui/field";
import { Link } from "@/i18n/navigation";
import { isIdentityApiError } from "@/lib/api/identity";
import {
  panditApi,
  type Availability,
  type BlockedDate,
  type WeeklyWindow,
} from "@/lib/api/pandit";
import {
  TIME_OPTIONS,
  todayInIndia,
  validateBlockedDates,
  validateWeekly,
  WEEKDAY_KEYS,
  WEEKDAY_ORDER,
} from "@/lib/pandit/availability";
import { LIMITS } from "@/lib/pandit-constants";
import { formatDate } from "./format";
import { PanditShell } from "./pandit-shell";
import { useApiAction } from "./use-api-action";
import { loadApplication } from "./use-application";

interface Loaded {
  availability: Availability;
  approved: boolean;
}

async function loadAll(): Promise<Loaded | null> {
  try {
    const [availability, app] = await Promise.all([
      panditApi.getAvailability(),
      loadApplication(),
    ]);
    return { availability, approved: app?.status === "approved" };
  } catch (e) {
    if (isIdentityApiError(e) && e.code === "APPLICATION_NOT_FOUND") return null;
    throw e;
  }
}

/** /pandit/availability: online toggle, weekly schedule and blocked dates. */
export function AvailabilityView() {
  const t = useTranslations("pandit");
  const describe = useIdentityErrorMessage();
  const { state, reload } = useResource<Loaded | null>(loadAll);

  return (
    <PanditShell title={t("availability.title")} lead={t("availability.lead")}>
      {state.status === "loading" ? (
        <ListSkeleton rows={3} label={t("loading")} />
      ) : state.status === "error" ? (
        <ErrorNotice onRetry={reload} retryLabel={t("retry")}>
          {describe(state.error)}
        </ErrorNotice>
      ) : state.data === null ? (
        <Card className="flex flex-col gap-4">
          <p className="type-body text-ctx-body">{t("availability.noApplication")}</p>
          <div>
            <Button asChild>
              <Link href="/pandit">{t("availability.goDashboard")}</Link>
            </Button>
          </div>
        </Card>
      ) : (
        <div className="flex flex-col gap-8">
          <OnlineToggle
            initial={state.data.availability}
            approved={state.data.approved}
          />
          <WeeklyEditor initial={state.data.availability.weekly} />
          <BlockedEditor initial={state.data.availability.blockedDates} />
        </div>
      )}
    </PanditShell>
  );
}

function OnlineToggle({
  initial,
  approved,
}: {
  initial: Availability;
  approved: boolean;
}) {
  const t = useTranslations("pandit.availability");
  const [online, setOnline] = useState(initial.isOnline);
  const { busy, error, run } = useApiAction();
  return (
    <Card className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="type-h3 text-ctx-heading">{t("onlineTitle")}</h2>
        <Badge variant={online ? "success" : "neutral"}>
          {online ? t("online") : t("offline")}
        </Badge>
      </div>
      <p className="type-body-sm text-ctx-body">
        {approved ? t("onlineHelp") : t("onlineNotApproved")}
      </p>
      {error ? <ErrorNotice>{error}</ErrorNotice> : null}
      <div>
        <Button
          disabled={busy || !approved}
          aria-pressed={online}
          onClick={async () => {
            const r = await run(() => panditApi.setOnline(!online));
            if (r.ok) setOnline(r.value);
          }}
        >
          {online ? t("goOffline") : t("goOnline")}
        </Button>
      </div>
    </Card>
  );
}

function WeeklyEditor({ initial }: { initial: WeeklyWindow[] }) {
  const t = useTranslations("pandit.availability");
  const [windows, setWindows] = useState<WeeklyWindow[]>(initial);
  const [problem, setProblem] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const { busy, error, run } = useApiAction();

  const update = (index: number, patch: Partial<WeeklyWindow>) => {
    setSaved(null);
    setWindows((list) => list.map((w, i) => (i === index ? { ...w, ...patch } : w)));
  };

  return (
    <Card className="flex flex-col gap-5">
      <h2 className="type-h3 text-ctx-heading">{t("weeklyTitle")}</h2>
      <p className="type-body-sm text-ctx-body">{t("weeklyHelp")}</p>
      {WEEKDAY_ORDER.map((weekday) => {
        const day = windows
          .map((w, index) => ({ w, index }))
          .filter(({ w }) => w.weekday === weekday);
        const label = t(`days.${WEEKDAY_KEYS[weekday]}`);
        return (
          <fieldset
            key={weekday}
            className="flex flex-col gap-2 border-t border-ctx-line pt-4"
          >
            <legend className="type-label text-ctx-heading">{label}</legend>
            {day.length === 0 ? (
              <p className="type-body-sm text-ctx-muted">{t("dayOff")}</p>
            ) : null}
            {day.map(({ w, index }) => (
              <div key={index} className="flex flex-wrap items-end gap-3">
                <Field label={t("from")} className="min-w-32 flex-1">
                  {(p) => (
                    <Select
                      {...p}
                      value={w.start}
                      onChange={(e) => update(index, { start: e.target.value })}
                    >
                      {TIME_OPTIONS.map((o) => (
                        <option key={o} value={o}>
                          {o}
                        </option>
                      ))}
                    </Select>
                  )}
                </Field>
                <Field label={t("to")} className="min-w-32 flex-1">
                  {(p) => (
                    <Select
                      {...p}
                      value={w.end}
                      onChange={(e) => update(index, { end: e.target.value })}
                    >
                      {TIME_OPTIONS.map((o) => (
                        <option key={o} value={o}>
                          {o}
                        </option>
                      ))}
                    </Select>
                  )}
                </Field>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t("removeWindow", { day: label })}
                  onClick={() => {
                    setSaved(null);
                    setWindows((list) => list.filter((_, i) => i !== index));
                  }}
                >
                  <Trash2Icon aria-hidden="true" className="size-4" />
                </Button>
              </div>
            ))}
            {day.length < LIMITS.windowsPerDay ? (
              <div>
                <Button
                  variant="secondary-light"
                  size="sm"
                  onClick={() => {
                    setSaved(null);
                    setWindows((list) => [
                      ...list,
                      { weekday, start: "06:00", end: "12:00" },
                    ]);
                  }}
                >
                  <PlusIcon aria-hidden="true" className="size-4" />
                  {t("addWindow", { day: label })}
                </Button>
              </div>
            ) : null}
          </fieldset>
        );
      })}
      {problem ? <ErrorNotice>{problem}</ErrorNotice> : null}
      {error ? <ErrorNotice>{error}</ErrorNotice> : null}
      <SuccessNotice message={saved} />
      <div>
        <Button
          disabled={busy}
          onClick={async () => {
            const found = validateWeekly(windows);
            if (found) {
              setProblem(
                t(`problems.${found.problem}`, {
                  day: t(`days.${WEEKDAY_KEYS[found.weekday]}`),
                }),
              );
              return;
            }
            setProblem(null);
            const r = await run(() => panditApi.saveWeekly(windows));
            if (r.ok) {
              setWindows(r.value);
              setSaved(t("weeklySaved"));
            }
          }}
        >
          {busy ? t("saving") : t("saveWeekly")}
        </Button>
      </div>
    </Card>
  );
}

function BlockedEditor({ initial }: { initial: BlockedDate[] }) {
  const t = useTranslations("pandit.availability");
  const locale = useLocale();
  const today = todayInIndia();
  const [dates, setDates] = useState<BlockedDate[]>(initial);
  const [newDate, setNewDate] = useState("");
  const [newReason, setNewReason] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const { busy, error, run } = useApiAction();

  const add = () => {
    const next = [
      ...dates.filter((d) => d.date >= today),
      { date: newDate, reason: newReason.trim() || null },
    ];
    const found = validateBlockedDates(next, today);
    if (found) return setProblem(t(`blockedProblems.${found}`));
    setProblem(null);
    setSaved(null);
    setDates(
      [...dates, { date: newDate, reason: newReason.trim() || null }].sort((a, b) =>
        a.date.localeCompare(b.date),
      ),
    );
    setNewDate("");
    setNewReason("");
  };

  return (
    <Card className="flex flex-col gap-5">
      <h2 className="type-h3 text-ctx-heading">{t("blockedTitle")}</h2>
      <p className="type-body-sm text-ctx-body">{t("blockedHelp")}</p>
      <div className="grid gap-4 sm:grid-cols-[auto_1fr_auto] sm:items-end">
        <Field label={t("date")}>
          {(p) => (
            <Input
              {...p}
              type="date"
              min={today}
              value={newDate}
              onChange={(e) => setNewDate(e.target.value)}
            />
          )}
        </Field>
        <Field label={t("reason")}>
          {(p) => (
            <Input
              {...p}
              maxLength={120}
              value={newReason}
              onChange={(e) => setNewReason(e.target.value)}
            />
          )}
        </Field>
        <Button variant="secondary-light" onClick={add} disabled={newDate === ""}>
          {t("addDate")}
        </Button>
      </div>
      {dates.length === 0 ? (
        <p className="type-body-sm text-ctx-muted">{t("noBlocked")}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {dates.map((d) => (
            <li
              key={d.date}
              className="flex items-center justify-between gap-3 rounded-lg border border-ctx-line p-3"
            >
              <span className="type-body-sm text-ctx-heading">
                {formatDate(d.date, locale)}
                {d.reason ? <span className="text-ctx-muted"> · {d.reason}</span> : null}
              </span>
              <Button
                variant="ghost"
                size="icon"
                aria-label={t("removeDate", { date: formatDate(d.date, locale) })}
                onClick={() => {
                  setSaved(null);
                  setDates((list) => list.filter((x) => x.date !== d.date));
                }}
              >
                <Trash2Icon aria-hidden="true" className="size-4" />
              </Button>
            </li>
          ))}
        </ul>
      )}
      {problem ? <ErrorNotice>{problem}</ErrorNotice> : null}
      {error ? <ErrorNotice>{error}</ErrorNotice> : null}
      <SuccessNotice message={saved} />
      <div>
        <Button
          disabled={busy}
          onClick={async () => {
            const r = await run(() => panditApi.saveBlockedDates(dates));
            if (r.ok) {
              setDates(r.value);
              setSaved(t("blockedSaved"));
            }
          }}
        >
          {busy ? t("saving") : t("saveBlocked")}
        </Button>
      </div>
    </Card>
  );
}
