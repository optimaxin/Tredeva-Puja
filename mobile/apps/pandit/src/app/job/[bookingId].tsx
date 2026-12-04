import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, Linking, Platform, Text, TextInput, View } from "react-native";
import { isApiError, radii, spacing, touchTargetLarge } from "@tredeva/shared";
import { useAuth, useTheme } from "@tredeva/app-kit";
import { panditApi, type JobDetail } from "../../api";
import { formatWhen, pujaName } from "../../components/offer-card";
import { Banner, BigButton, Card, H2, Loading, Pill, Row, Screen } from "../../components/ui";
import { errorKey } from "../../lib/error-keys";
import { applyOptimistic, isOtpValid, nextAction, otpErrorKey, sanitizeOtp, type JobAction } from "../../lib/job-flow";
import { isQueueable } from "../../lib/action-outbox";
import { navigationCandidates, navigationLinks } from "../../lib/maps";
import { classifyFailure } from "../../lib/tracking/flush";
import { shouldShareLocation } from "../../lib/tracking/policy";
import { flushActions, queueAction, readOutbox } from "../../native/outbox-runtime";
import { flushPings } from "../../native/flush-pings";
import { trackingStore } from "../../native/runtime";
import { startTracking, stopTracking, type TrackingPermission } from "../../native/tracking";
import { useStrings, type StringKey } from "../../strings";

export default function JobScreen() {
  const { bookingId } = useLocalSearchParams<{ bookingId: string }>();
  const theme = useTheme();
  const router = useRouter();
  const { t, locale } = useStrings();
  const { send } = useAuth();
  const api = useMemo(() => panditApi(send), [send]);
  const [job, setJob] = useState<JobDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<JobAction | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [queued, setQueued] = useState(false);
  const [otp, setOtp] = useState("");
  const [perm, setPerm] = useState<TrackingPermission | null>(null);
  const [pending, setPending] = useState(0);

  const labels = useMemo(() => ({ app: t("appName"), body: t("trackingOn") }), [t]);

  const syncTracking = useCallback(
    async (j: Pick<JobDetail, "bookingId" | "status">) => {
      try {
        if (shouldShareLocation(j.status)) setPerm(await startTracking(j.bookingId, j.status, labels));
        else {
          await stopTracking(j.bookingId);
          setPerm(null);
          void flushPings().catch(() => undefined);
        }
      } catch {
        /* location services unavailable: the job flow itself must keep working */
      }
      setPending(await trackingStore.count());
    },
    [labels],
  );

  const load = useCallback(async () => {
    if (!bookingId) return;
    setLoading(true);
    try {
      const j = await api.job(bookingId);
      const out = await readOutbox();
      const waiting = out.items.filter((i) => i.bookingId === bookingId);
      // Show queued steps on top of the server view so a reopened screen is not "behind" the pandit's own taps.
      const view = waiting.reduce((acc, i) => applyOptimistic(acc, i.action), j);
      setQueued(waiting.length > 0);
      setJob(view);
      setError(null);
      await syncTracking(view);
    } catch (e) {
      setError(errorKey(isApiError(e) ? e.code : undefined, isApiError(e) ? e.status : undefined));
    } finally {
      setLoading(false);
    }
  }, [api, bookingId, syncTracking]);

  useEffect(() => {
    void load();
  }, [load]);

  async function perform(action: Exclude<JobAction, "start">) {
    if (!job) return;
    setBusy(action);
    setError(null);
    try {
      const next = await api.act(job.bookingId, action);
      setJob(next);
      setQueued(false);
      await syncTracking(next);
    } catch (e) {
      if (isQueueable(action) && classifyFailure(e) === "retry") {
        await queueAction(job.bookingId, action);
        const view = applyOptimistic(job, action);
        setJob(view);
        setQueued(true);
        await syncTracking(view);
        void flushActions().then((r) => r.sent > 0 && void load());
      } else {
        setError(errorKey(isApiError(e) ? e.code : undefined, isApiError(e) ? e.status : undefined));
      }
    } finally {
      setBusy(null);
    }
  }

  async function startPuja() {
    if (!job || !isOtpValid(otp)) return;
    setBusy("start");
    setError(null);
    try {
      const next = await api.start(job.bookingId, otp);
      setJob(next);
      setOtp("");
      await syncTracking(next);
    } catch (e) {
      const code = isApiError(e) ? e.code : undefined;
      if (code === "OTP_INVALID" || code === "OTP_LOCKED") {
        setError(otpErrorKey(code, null));
        void api.job(job.bookingId).then(setJob).catch(() => undefined); // refresh attemptsLeft / locked
      } else setError(errorKey(code, isApiError(e) ? e.status : undefined));
      setOtp("");
    } finally {
      setBusy(null);
    }
  }

  function confirmComplete() {
    Alert.alert(t("confirmComplete"), undefined, [
      { text: t("no"), style: "cancel" },
      { text: t("yes"), onPress: () => void perform("complete") },
    ]);
  }

  async function openMaps() {
    if (!job?.address) return Alert.alert(t("noAddress"));
    const links = navigationLinks(job.address);
    if (!links) return Alert.alert(t("noAddress"));
    for (const url of navigationCandidates(links, Platform.OS)) {
      try {
        // canOpenURL needs the scheme declared on iOS (LSApplicationQueriesSchemes); openURL falls through on failure.
        await Linking.openURL(url);
        return;
      } catch {
        /* try the next candidate */
      }
    }
    Alert.alert(t("mapsFailed"));
  }

  if (loading && !job) return <Screen><Loading label={t("loading")} /></Screen>;
  if (!job) {
    return (
      <Screen>
        {error ? <Banner tone="error">{t(error as StringKey)}</Banner> : null}
        <BigButton label={t("retry")} onPress={() => void load()} />
      </Screen>
    );
  }

  const action = nextAction(job);
  const sharing = shouldShareLocation(job.status);
  const addr = job.address;
  const otpLocked = job.otp?.locked ?? false;
  const actionLabel = action ? t(action) : null;

  return (
    <Screen onRefresh={() => void load()} refreshing={loading}>
      <Stack.Screen options={{ title: pujaName(job.puja, locale) }} />
      <Text style={{ color: theme.text, fontSize: 28, fontWeight: "700" }}>{pujaName(job.puja, locale)}</Text>
      <View style={{ flexDirection: "row", gap: spacing.sm, marginVertical: spacing.sm }}>
        <Pill>{job.code}</Pill>
        <Pill tone={job.status === "completed" ? "ok" : "info"}>{job.status.replace(/_/g, " ")}</Pill>
      </View>

      {queued ? <Banner tone="info">{t("queuedWillSend")}</Banner> : null}
      {error ? <Banner tone="error">{t(error as StringKey)}</Banner> : null}
      {error === "otpInvalid" && job.otp ? <Banner tone="error">{t("otpAttemptsLeft", { n: job.otp.attemptsLeft })}</Banner> : null}

      {action === "start" ? (
        <Card>
          <Text style={{ color: theme.text, fontSize: 20, fontWeight: "700", marginBottom: spacing.sm }}>{t("otpTitle")}</Text>
          <Text style={{ color: theme.textMuted, fontSize: 16, marginBottom: spacing.md }}>{t("otpHint")}</Text>
          {otpLocked ? (
            <Banner tone="error">{t("otpLocked")}</Banner>
          ) : (
            <>
              <TextInput
                accessibilityLabel={t("otpTitle")}
                value={otp}
                onChangeText={(v) => setOtp(sanitizeOtp(v))}
                keyboardType="number-pad"
                maxLength={4}
                autoComplete="one-time-code"
                textContentType="oneTimeCode"
                style={{ minHeight: touchTargetLarge + 12, fontSize: 36, letterSpacing: 12, textAlign: "center", color: theme.text, borderColor: theme.border, borderWidth: 1, borderRadius: radii.md, marginBottom: spacing.md, backgroundColor: theme.surface }}
              />
              <BigButton label={t("start")} busy={busy === "start"} disabled={!isOtpValid(otp)} onPress={() => void startPuja()} />
            </>
          )}
        </Card>
      ) : actionLabel && action ? (
        <BigButton
          label={actionLabel}
          busy={busy === action}
          disabled={queued && (action === "depart" || action === "arrive" || action === "complete") && busy !== null}
          onPress={() => (action === "complete" ? confirmComplete() : void perform(action as Exclude<JobAction, "start">))}
        />
      ) : null}

      {job.mode === "offline" && job.status !== "completed" ? (
        <>
          <BigButton variant="secondary" label={t("navigate")} onPress={() => void openMaps()} />
          <BigButton variant="secondary" label={t("kitScan")} onPress={() => router.push({ pathname: "/kit-scan/[bookingId]", params: { bookingId: job.bookingId } })} />
        </>
      ) : null}

      {sharing ? (
        <Banner tone={perm === "always" ? "ok" : "info"}>
          {t("trackingOn")}
          {perm === "foreground" ? ` ${t("locationLimited")}` : ""}
          {pending > 0 ? ` ${t("pendingPings", { n: pending })}` : ""}
        </Banner>
      ) : null}

      <H2>{t("jobDetails")}</H2>
      <Card>
        <Row label={t("when")} value={formatWhen(job.scheduledFor, locale)} />
        <Row label={t("duration")} value={`${job.durationMinutes} ${t("minutes")}`} />
        <Row label={t("customer")} value={job.customerFirstName} />
        <Row label={t("address")} value={addr ? [addr.line1, addr.line2, addr.landmark, addr.city, addr.pincode].filter(Boolean).join(", ") : null} />
        <Row label={t("sankalp")} value={job.sankalpName} />
        <Row label={t("gotra")} value={job.gotra} />
        <Row label={t("language")} value={job.language} />
        <Row label={t("notes")} value={job.notes} />
      </Card>
    </Screen>
  );
}
