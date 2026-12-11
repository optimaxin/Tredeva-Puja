import { Stack } from "expo-router";
import { useCallback, useMemo, useState } from "react";
import { Pressable, Switch, Text, View } from "react-native";
import { isApiError, radii, spacing } from "@tredeva/shared";
import { useAuth, useTheme } from "@tredeva/app-kit";
import { panditApi, type Availability, type BlockedDate, type WeeklyWindow } from "../api";
import { Field } from "../components/forms";
import { ResourceView } from "../components/resource-view";
import { Banner, BigButton, Body, Card, H2, Screen } from "../components/ui";
import { useCat } from "../hooks/use-cat";
import { useResource } from "../hooks/use-resource";
import { TIME_OPTIONS, todayInIndia, validateBlockedDates, validateWeekly, WEEKDAY_KEYS, WEEKDAY_ORDER } from "../lib/portal/availability";
import { LIMITS } from "../lib/portal/constants";
import { formatDate, stepTime } from "../lib/portal/format";

interface Loaded {
  availability: Availability;
  approved: boolean;
}

/** /pandit/availability: online toggle, weekly schedule (<=3 windows per day, 30-minute steps, IST) and blocked dates. */
export default function AvailabilityScreen() {
  const { c } = useCat();
  const { send } = useAuth();
  const api = useMemo(() => panditApi(send), [send]);
  const load = useCallback(async (): Promise<Loaded | null> => {
    try {
      const [availability, app] = await Promise.all([api.availability(), api.getApplication().catch((e) => (isApiError(e) && e.code === "APPLICATION_NOT_FOUND" ? null : Promise.reject(e)))]);
      return { availability, approved: app?.status === "approved" };
    } catch (e) {
      if (isApiError(e) && e.code === "APPLICATION_NOT_FOUND") return null;
      throw e;
    }
  }, [api]);
  const { state, reload } = useResource(load);
  return (
    <Screen>
      <Stack.Screen options={{ title: c("pandit.availability.title") }} />
      <Body muted>{c("pandit.availability.lead")}</Body>
      <ResourceView state={state} reload={reload}>
        {(data) =>
          data === null ? (
            <Banner tone="info">{c("pandit.availability.noApplication")}</Banner>
          ) : (
            <>
              <OnlineCard initial={data.availability.isOnline} approved={data.approved} api={api} />
              <WeeklyEditor initial={data.availability.weekly} api={api} />
              <BlockedEditor initial={data.availability.blockedDates} api={api} />
            </>
          )
        }
      </ResourceView>
    </Screen>
  );
}

function OnlineCard({ initial, approved, api }: { initial: boolean; approved: boolean; api: ReturnType<typeof panditApi> }) {
  const { c, err } = useCat();
  const theme = useTheme();
  const [online, setOnline] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function toggle(next: boolean) {
    setBusy(true);
    setError(null);
    try {
      setOnline(await api.setOnline(next));
    } catch (e) {
      setError(err(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
        <View style={{ flex: 1, paddingRight: spacing.md }}>
          <Text style={{ color: online ? "#166534" : theme.textMuted, fontSize: 24, fontWeight: "700" }}>{online ? c("pandit.availability.online") : c("pandit.availability.offline")}</Text>
          <Body muted>{approved ? c("pandit.availability.onlineHelp") : c("pandit.availability.onlineNotApproved")}</Body>
        </View>
        <Switch accessibilityLabel={online ? c("pandit.availability.goOffline") : c("pandit.availability.goOnline")} value={online} disabled={busy || !approved} onValueChange={(v) => void toggle(v)} style={{ transform: [{ scaleX: 1.4 }, { scaleY: 1.4 }] }} />
      </View>
      {error ? <Banner tone="error">{error}</Banner> : null}
    </Card>
  );
}

function Stepper({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const theme = useTheme();
  const btn = (txt: string, delta: number, a11y: string) => (
    <Pressable accessibilityRole="button" accessibilityLabel={a11y} onPress={() => onChange(stepTime(TIME_OPTIONS, value, delta))} style={{ width: 56, height: 56, alignItems: "center", justifyContent: "center", borderRadius: radii.md, borderWidth: 1, borderColor: theme.border }}>
      <Text style={{ color: theme.text, fontSize: 26 }}>{txt}</Text>
    </Pressable>
  );
  return (
    <View style={{ marginRight: spacing.md, marginBottom: spacing.sm }}>
      <Text style={{ color: theme.textMuted, fontSize: 14 }}>{label}</Text>
      <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.sm }}>
        {btn("−", -1, `${label} −30`)}
        <Text style={{ color: theme.text, fontSize: 22, fontWeight: "700", minWidth: 70, textAlign: "center" }}>{value}</Text>
        {btn("+", 1, `${label} +30`)}
      </View>
    </View>
  );
}

function WeeklyEditor({ initial, api }: { initial: WeeklyWindow[]; api: ReturnType<typeof panditApi> }) {
  const { c, err } = useCat();
  const theme = useTheme();
  const [windows, setWindows] = useState<WeeklyWindow[]>(initial);
  const [problem, setProblem] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const update = (index: number, patch: Partial<WeeklyWindow>) => {
    setSaved(null);
    setWindows((list) => list.map((w, i) => (i === index ? { ...w, ...patch } : w)));
  };
  async function save() {
    const found = validateWeekly(windows);
    if (found) return setProblem(c(`pandit.availability.problems.${found.problem}`, { day: c(`pandit.availability.days.${WEEKDAY_KEYS[found.weekday]}`) }));
    setProblem(null);
    setError(null);
    setBusy(true);
    try {
      setWindows(await api.saveWeekly(windows));
      setSaved(c("pandit.availability.weeklySaved"));
    } catch (e) {
      setError(err(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <H2>{c("pandit.availability.weeklyTitle")}</H2>
      <Body muted>{c("pandit.availability.weeklyHelp")}</Body>
      {WEEKDAY_ORDER.map((weekday) => {
        const day = windows.map((w, index) => ({ w, index })).filter(({ w }) => w.weekday === weekday);
        const label = c(`pandit.availability.days.${WEEKDAY_KEYS[weekday]}`);
        return (
          <Card key={weekday}>
            <Text style={{ color: theme.text, fontSize: 19, fontWeight: "700" }}>{label}</Text>
            {day.length === 0 ? <Body muted>{c("pandit.availability.dayOff")}</Body> : null}
            {day.map(({ w, index }) => (
              <View key={index} style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "flex-end", marginTop: spacing.sm }}>
                <Stepper label={c("pandit.availability.from")} value={w.start} onChange={(v) => update(index, { start: v })} />
                <Stepper label={c("pandit.availability.to")} value={w.end} onChange={(v) => update(index, { end: v })} />
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={c("pandit.availability.removeWindow", { day: label })}
                  onPress={() => {
                    setSaved(null);
                    setWindows((list) => list.filter((_, i) => i !== index));
                  }}
                  style={{ height: 56, paddingHorizontal: spacing.md, justifyContent: "center", marginBottom: spacing.sm }}
                >
                  <Text style={{ color: theme.danger, fontSize: 18 }}>✕</Text>
                </Pressable>
              </View>
            ))}
            {day.length < LIMITS.windowsPerDay ? (
              <BigButton
                variant="secondary"
                label={c("pandit.availability.addWindow", { day: label })}
                onPress={() => {
                  setSaved(null);
                  setWindows((list) => [...list, { weekday, start: "06:00", end: "12:00" }]);
                }}
              />
            ) : null}
          </Card>
        );
      })}
      {problem ? <Banner tone="error">{problem}</Banner> : null}
      {error ? <Banner tone="error">{error}</Banner> : null}
      {saved ? <Banner tone="ok">{saved}</Banner> : null}
      <BigButton label={busy ? c("pandit.availability.saving") : c("pandit.availability.saveWeekly")} busy={busy} onPress={() => void save()} />
    </>
  );
}

function BlockedEditor({ initial, api }: { initial: BlockedDate[]; api: ReturnType<typeof panditApi> }) {
  const { c, err, locale } = useCat();
  const theme = useTheme();
  const today = todayInIndia();
  const [dates, setDates] = useState<BlockedDate[]>(initial);
  const [newDate, setNewDate] = useState("");
  const [newReason, setNewReason] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function add() {
    const entry = { date: newDate.trim(), reason: newReason.trim() || null };
    // Past dates already on the list are ignored by the check (they cannot be edited), as on the web.
    const found = validateBlockedDates([...dates.filter((d) => d.date >= today), entry], today);
    if (found) return setProblem(c(`pandit.availability.blockedProblems.${found}`));
    setProblem(null);
    setSaved(null);
    setDates([...dates, entry].sort((a, b) => a.date.localeCompare(b.date)));
    setNewDate("");
    setNewReason("");
  }
  async function save() {
    setBusy(true);
    setError(null);
    try {
      setDates(await api.saveBlockedDates(dates));
      setSaved(c("pandit.availability.blockedSaved"));
    } catch (e) {
      setError(err(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <H2>{c("pandit.availability.blockedTitle")}</H2>
      <Body muted>{c("pandit.availability.blockedHelp")}</Body>
      <Card>
        <Field label={`${c("pandit.availability.date")} (YYYY-MM-DD)`} value={newDate} onChangeText={setNewDate} keyboardType="numbers-and-punctuation" maxLength={10} placeholder={today} />
        <Field label={c("pandit.availability.reason")} value={newReason} onChangeText={setNewReason} maxLength={120} />
        <BigButton variant="secondary" label={c("pandit.availability.addDate")} disabled={newDate.trim() === ""} onPress={add} />
      </Card>
      {dates.length === 0 ? <Body muted>{c("pandit.availability.noBlocked")}</Body> : null}
      {dates.map((d) => (
        <Card key={d.date} style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
          <Text style={{ color: theme.text, fontSize: 18, flex: 1 }}>
            {formatDate(d.date, locale)}
            {d.reason ? ` · ${d.reason}` : ""}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={c("pandit.availability.removeDate", { date: formatDate(d.date, locale) })}
            onPress={() => {
              setSaved(null);
              setDates((list) => list.filter((x) => x.date !== d.date));
            }}
            style={{ width: 56, height: 56, alignItems: "center", justifyContent: "center" }}
          >
            <Text style={{ color: theme.danger, fontSize: 20 }}>✕</Text>
          </Pressable>
        </Card>
      ))}
      {problem ? <Banner tone="error">{problem}</Banner> : null}
      {error ? <Banner tone="error">{error}</Banner> : null}
      {saved ? <Banner tone="ok">{saved}</Banner> : null}
      <BigButton label={busy ? c("pandit.availability.saving") : c("pandit.availability.saveBlocked")} busy={busy} onPress={() => void save()} />
    </>
  );
}
