import { useRouter } from "expo-router";
import { useState, type ReactNode } from "react";
import { Share, Text, View } from "react-native";
import { spacing } from "@tredeva/shared";
import { useTheme } from "@tredeva/app-kit";
import { capPercent, computeDelta, deltaLabel, deltaTone, MAX_PERCENT_SHOWN } from "../lib/delta";
import { stripBom } from "../lib/csv";
import { MAX_RANGE_DAYS, RANGE_PRESETS, matchPreset, rangeForPreset, rangeProblem, type RangePreset } from "../lib/range";
import { formatDateTimeIst } from "../lib/time";
import type { DateRange, PendingRef } from "../lib/types";
import { usePortal } from "../state/portal";
import type { LoadState } from "../state/use-load";
import { useT } from "../strings";
import { Banner, BigButton, Body, Card, Chip, Field, Loading, Pill, Screen, type Tone } from "./ui";

export function DateTime({ iso }: { iso: string | null | undefined }) {
  const { locale } = useT();
  return <>{iso ? formatDateTimeIst(iso, locale) : "–"}</>;
}

const STATUS_TONE: Record<string, Tone> = {
  paid: "ok",
  confirmed: "ok",
  processed: "ok",
  open: "ok",
  approved: "ok",
  active: "ok",
  created: "muted",
  held: "warn",
  pending: "warn",
  closed: "muted",
  withdrawn: "muted",
  failed: "error",
  rejected: "error",
  cancelled: "muted",
  expired: "muted",
  refunded: "warn",
  reversed: "warn",
  full: "muted",
};

/** A status as a labelled badge (the text always says it: colour is never the only channel). */
export function StatusBadge({ group, value }: { group: "chadawaStatus" | "transferStatus" | "bookingStatus" | "slotStatus" | "requestStatus"; value: string }) {
  const { t } = useT();
  const key = `templePortal.${group}.${value}`;
  const label = t(key);
  return <Pill tone={STATUS_TONE[value] ?? "muted"}>{label === key ? value : label}</Pill>;
}

/** Wraps a LoadState: spinner, error with retry, or the content. */
export function LoadBoundary<T>({ state, onRetry, children }: { state: LoadState<T>; onRetry: () => void; children: (data: T) => ReactNode }) {
  const { tp, err } = useT();
  if (state.status === "loading") return <Loading label={tp("common.loading")} />;
  if (state.status === "error")
    return (
      <View>
        <Banner tone="error">{`${tp("common.loadError")} ${err(state.error)}`}</Banner>
        <BigButton variant="secondary" label={tp("common.retry")} onPress={onRetry} />
      </View>
    );
  return <>{children(state.data)}</>;
}

export function EmptyState({ children }: { children: ReactNode }) {
  return (
    <Card>
      <Body>{children}</Body>
    </Card>
  );
}

/** Explains why write controls are missing or disabled: viewer = read-only; suspended temple = no changes. */
export function WriteNotice() {
  const { tp } = useT();
  const { caps } = usePortal();
  if (!caps.blockedReason) return null;
  return <Banner tone="info">{tp(`writeNotice.${caps.blockedReason}`)}</Banner>;
}

/** Explains that a decision needs an administrator, next to the form that files the request. */
export function ApprovalNote() {
  const { tp } = useT();
  return <Banner tone="warn">{tp("common.needsApproval")}</Banner>;
}

/** Pending requests on a target; managers and owners open them, viewers only see the label (the API refuses them). */
export function PendingRequests({ refs }: { refs: PendingRef[] | undefined }) {
  const { tp } = useT();
  const { caps } = usePortal();
  const router = useRouter();
  if (!refs || refs.length === 0) return null;
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap" }} accessibilityLabel={tp("common.pendingRequests")}>
      {refs.map((r) => {
        const label = tp("common.pendingRequest", { kind: tp(`requestKind.${r.kind}`) });
        return caps.canDecide ? (
          <Chip key={r.id} label={label} onPress={() => router.push(`/requests/${r.id}` as never)} />
        ) : (
          <Pill key={r.id} tone="warn">
            {label}
          </Pill>
        );
      })}
    </View>
  );
}

/** "Load more" for a paged list. */
export function LoadMore({ hasMore, busy, error, onPress }: { hasMore: boolean; busy: boolean; error: unknown; onPress: () => void }) {
  const { tp, err } = useT();
  if (!hasMore && !error) return null;
  return (
    <View>
      {error ? <Banner tone="error">{err(error)}</Banner> : null}
      {hasMore ? <BigButton variant="secondary" label={tp("common.loadMore")} busy={busy} onPress={onPress} /> : null}
    </View>
  );
}

/**
 * CSV export (manager and owner; the button is not rendered for viewers by the caller): fetches the CSV with the bearer
 * token and hands the text to the system share sheet (React Native Share; expo-sharing is not installed).
 */
export function ExportButton({ label, filename, fetchText }: { label: string; filename: string; fetchText: () => Promise<string> }) {
  const { err, tl } = useT();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run() {
    setBusy(true);
    setError(null);
    try {
      const text = stripBom(await fetchText());
      if (!text.trim()) {
        setError(tl("csvEmpty"));
        return;
      }
      await Share.share({ title: filename, message: text });
    } catch (e) {
      setError(err(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <View>
      <BigButton variant="secondary" label={label} busy={busy} onPress={() => void run()} />
      {error ? <Banner tone="error">{error}</Banner> : null}
    </View>
  );
}

/**
 * Date range for stats and exports: presets (computed in IST) and a custom from/to. The range is only handed up when
 * it is valid (max 366 days, from not after to).
 */
export function DateRangePicker({ value, onChange, maxDays = MAX_RANGE_DAYS, presets = RANGE_PRESETS }: { value: DateRange; onChange: (r: DateRange) => void; maxDays?: number; presets?: readonly RangePreset[] }) {
  const { tp, tl } = useT();
  const theme = useTheme();
  const active = matchPreset(value);
  const [custom, setCustom] = useState<DateRange>(value);
  const [open, setOpen] = useState(false);
  const [showProblem, setShowProblem] = useState(false);
  const problem = rangeProblem(custom, maxDays);
  function pick(p: RangePreset) {
    const next = rangeForPreset(p);
    setCustom(next);
    setOpen(false);
    setShowProblem(false);
    onChange(next);
  }
  function apply() {
    setShowProblem(true);
    if (!problem) onChange(custom);
  }
  return (
    <View style={{ marginBottom: spacing.md }}>
      <Text style={{ color: theme.textMuted, fontSize: 13, marginBottom: spacing.xs }}>{tp("range.presets")}</Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
        {presets.map((p) => (
          <Chip key={p} label={tp(`range.preset.${p}`)} selected={active === p && !open} onPress={() => pick(p)} />
        ))}
        <Chip label={tp("range.custom")} selected={active === null || open} onPress={() => setOpen((v) => !v)} />
      </View>
      <Text style={{ color: theme.textMuted, fontSize: 13, marginBottom: spacing.sm }}>{tp("range.summary", { from: value.from, to: value.to })}</Text>
      {open || active === null ? (
        <View>
          <Field label={tp("range.from")} value={custom.from} onChangeText={(v) => setCustom({ ...custom, from: v.trim() })} placeholder={tl("dateHint")} keyboardType="numbers-and-punctuation" maxLength={10} />
          <Field
            label={tp("range.to")}
            value={custom.to}
            onChangeText={(v) => setCustom({ ...custom, to: v.trim() })}
            placeholder={tl("dateHint")}
            keyboardType="numbers-and-punctuation"
            maxLength={10}
            error={showProblem && problem ? tp(`range.problem.${problem}`, { max: maxDays }) : null}
          />
          <BigButton variant="secondary" compact label={tp("range.apply")} onPress={apply} />
        </View>
      ) : null}
    </View>
  );
}

/**
 * One number with an optional change against the previous period. `upIsGood`: true when more is better, false when more
 * is worse (failed transfers, refunds), null when it is only information. The change always has a sign and words.
 */
export function StatCard({ label, value, current, previous, upIsGood, hint }: { label: string; value: string; current: number; previous?: number | null; upIsGood: boolean | null; hint?: string }) {
  const { tp } = useT();
  const theme = useTheme();
  const delta = capPercent(computeDelta(current, previous));
  const tone = deltaTone(delta, upIsGood);
  const color = tone === "good" ? "#166534" : tone === "bad" ? theme.danger : theme.textMuted;
  const capped = delta.percent === MAX_PERCENT_SHOWN;
  const arrow = delta.direction === "up" ? "▲ " : delta.direction === "down" ? "▼ " : delta.direction === "new" ? "✦ " : "– ";
  return (
    <Card style={{ flexGrow: 1, flexBasis: "46%", marginHorizontal: 4 }}>
      <Text style={{ color: theme.textMuted, fontSize: 13 }}>{label}</Text>
      <Text style={{ color: theme.text, fontSize: 21, fontWeight: "700", marginTop: 2 }}>{value}</Text>
      {delta.direction !== "none" ? (
        <Text style={{ color, fontSize: 13, fontWeight: "600", marginTop: 2 }}>
          {arrow}
          {delta.direction === "new" ? tp("stat.new") : `${deltaLabel(delta)}${capped ? "+" : ""}`}
          <Text style={{ color: theme.textMuted, fontWeight: "400" }}>{` ${tp("stat.vsPrevious")}`}</Text>
        </Text>
      ) : null}
      {hint ? <Text style={{ color: theme.textMuted, fontSize: 13, marginTop: 2 }}>{hint}</Text> : null}
    </Card>
  );
}

/** Horizontal bars with a label and a value text (breakdowns); the value text always carries the number. */
export function BarList({ items }: { items: { id: string; label: string; value: number; valueText: string; muted?: boolean; detail?: ReactNode }[] }) {
  const theme = useTheme();
  const max = items.reduce((m, i) => Math.max(m, i.value), 0);
  return (
    <View>
      {items.map((i) => (
        <View key={i.id} style={{ marginBottom: spacing.md, opacity: i.muted ? 0.6 : 1 }}>
          <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
            <Text style={{ color: theme.text, fontSize: 15, flex: 1, marginRight: spacing.sm }}>{i.label}</Text>
            <Text style={{ color: theme.text, fontSize: 15, fontWeight: "700" }}>{i.valueText}</Text>
          </View>
          <View style={{ height: 8, borderRadius: 4, backgroundColor: theme.border, marginTop: 4 }}>
            <View style={{ height: 8, borderRadius: 4, width: `${max > 0 ? Math.max(2, Math.round((i.value / max) * 100)) : 0}%`, backgroundColor: theme.accent }} />
          </View>
          {i.detail ? <View style={{ marginTop: 4 }}>{i.detail}</View> : null}
        </View>
      ))}
    </View>
  );
}

/** Frame for the portal pages: the temple's name, the signed-in role, a suspended-temple banner, then the page. */
export function PortalScreen({ children, onRefresh, refreshing }: { children: ReactNode; onRefresh?: () => void; refreshing?: boolean }) {
  const { tp } = useT();
  const theme = useTheme();
  const { me, templeName } = usePortal();
  return (
    <Screen onRefresh={onRefresh} refreshing={refreshing}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", marginBottom: spacing.sm }}>
        <Text style={{ color: theme.text, fontSize: 15, fontWeight: "700", marginRight: spacing.sm }}>{templeName}</Text>
        <Text style={{ color: theme.textMuted, fontSize: 14, marginRight: spacing.sm }}>{`· ${me.temple.city}`}</Text>
        <Pill tone="muted">{tp(`role.${me.user.portalRole}`)}</Pill>
      </View>
      {me.temple.status === "suspended" ? (
        <Banner tone="warn">{`${tp("suspended.title")}. ${tp("suspended.body")}`}</Banner>
      ) : null}
      {children}
    </Screen>
  );
}
