import { useRouter } from "expo-router";
import { useCallback, useMemo } from "react";
import { Linking, Text, View } from "react-native";
import { spacing } from "@tredeva/shared";
import { useAuth, useTheme } from "@tredeva/app-kit";
import { panditApi, type PanditApplication, type PanditStatus } from "../api";
import { useCat, webLink } from "../hooks/use-cat";
import { useResource } from "../hooks/use-resource";
import { CHECKLIST_KEYS, computeMissing } from "../lib/portal/application";
import { PROGRESS_STATUSES } from "../lib/portal/constants";
import { formatDateTime } from "../lib/portal/format";
import { awaitingApproval, buildOnboardingItems } from "../lib/portal/onboarding";
import { ProgressBar } from "./forms";
import { Banner, BigButton, Body, Card, H2, Loading, Pill } from "./ui";

const go = (router: ReturnType<typeof useRouter>, path: string) => router.push(path as never);

/** Verification path: done / current / upcoming (web StatusStepper). Off-path statuses are shown as a banner instead. */
export function StatusStepper({ status }: { status: PanditStatus }) {
  const { c } = useCat();
  const theme = useTheme();
  const current = (PROGRESS_STATUSES as readonly string[]).indexOf(status);
  return (
    <View accessibilityLabel={c("pandit.status.stepperLabel")} style={{ marginVertical: spacing.sm }}>
      {PROGRESS_STATUSES.map((step, index) => {
        const done = current > index || status === "approved";
        const active = current === index && status !== "approved";
        return (
          <View key={step} accessible accessibilityLabel={`${c(`pandit.status.${step}`)}: ${done ? c("pandit.status.done") : active ? c("pandit.status.current") : c("pandit.status.upcoming")}`} style={{ flexDirection: "row", alignItems: "center", marginBottom: spacing.sm }}>
            <Text style={{ width: 36, height: 36, textAlign: "center", textAlignVertical: "center", lineHeight: 34, borderRadius: 18, overflow: "hidden", borderWidth: 1, borderColor: done ? "#166534" : active ? theme.accent : theme.border, backgroundColor: done ? "#166534" : "transparent", color: done ? "#fff" : theme.text, fontSize: 16, fontWeight: "700" }}>
              {done ? "✓" : index + 1}
            </Text>
            <Text style={{ color: theme.text, fontSize: 17, fontWeight: active ? "700" : "400", marginLeft: spacing.md }}>{c(`pandit.status.${step}`)}</Text>
          </View>
        );
      })}
    </View>
  );
}

/** Where the application stands and what to do next (web ApplicationOverview). */
export function ApplicationOverview({ app, mustChangePassword }: { app: PanditApplication; mustChangePassword: boolean }) {
  const { c, locale } = useCat();
  const router = useRouter();
  const missing = computeMissing(app);
  const done = CHECKLIST_KEYS.length - missing.length;
  const offPath = app.status === "rejected" || app.status === "suspended" || app.status === "deactivated";
  const tone = offPath ? "error" : app.status === "approved" ? "ok" : "info";
  return (
    <>
      <Card>
        <Pill tone={tone}>{c(`pandit.status.${app.status}`)}</Pill>
        <Body style={{ marginTop: spacing.sm }}>{c(`pandit.dashboard.help.${app.status}`)}</Body>
        {offPath ? null : <StatusStepper status={app.status} />}
        {app.reviewNote ? (
          <Banner tone="info">
            {c("pandit.dashboard.reviewNote")}: {app.reviewNote}
          </Banner>
        ) : null}
        {app.interview && app.status === "interview_scheduled" ? (
          <>
            <H2>{c("pandit.dashboard.interviewTitle")}</H2>
            <Body>{formatDateTime(app.interview.scheduledAt, locale)}</Body>
            <BigButton label={c("pandit.dashboard.joinMeet")} onPress={() => void Linking.openURL(app.interview!.meetUrl).catch(() => undefined)} />
          </>
        ) : null}
      </Card>

      {app.status === "trial_puja" ? <OnboardingChecklist app={app} mustChangePassword={mustChangePassword} /> : null}

      {app.status === "pending" ? (
        <Card>
          <H2>{c("pandit.dashboard.progressTitle")}</H2>
          <Body>{c("pandit.dashboard.progressCount", { done, total: CHECKLIST_KEYS.length })}</Body>
          <ProgressBar percent={(done / CHECKLIST_KEYS.length) * 100} label={c("pandit.dashboard.progressTitle")} />
          <BigButton label={done === 0 ? c("pandit.dashboard.begin") : c("pandit.dashboard.continue")} onPress={() => go(router, "/application")} />
        </Card>
      ) : null}

      {app.status !== "pending" && app.status !== "deactivated" ? (
        <Card>
          <H2>{c("pandit.dashboard.nextTitle")}</H2>
          <BigButton variant="secondary" label={c("pandit.dashboard.goTraining")} onPress={() => go(router, "/training")} />
          <BigButton variant="secondary" label={c("pandit.dashboard.goAvailability")} onPress={() => go(router, "/availability")} />
        </Card>
      ) : null}
    </>
  );
}

const ITEM_ROUTE: Record<string, string> = { password: "/change-password", bank: "/bank", training: "/training", policies: "/training", schedule: "/availability" };

/** The onboarding to-do list for admin-created accounts (web OnboardingChecklist). A part that fails to load shows as not done. */
export function OnboardingChecklist({ app, mustChangePassword }: { app: PanditApplication; mustChangePassword: boolean }) {
  const { c } = useCat();
  const router = useRouter();
  const { send } = useAuth();
  const api = useMemo(() => panditApi(send), [send]);
  const load = useCallback(async () => {
    const [training, availability] = await Promise.allSettled([api.getTraining(), api.availability()]);
    if (training.status === "rejected" && availability.status === "rejected") throw training.reason;
    return { training: training.status === "fulfilled" ? training.value : null, availability: availability.status === "fulfilled" ? availability.value : null };
  }, [api]);
  const { state, reload } = useResource(load);
  return (
    <Card>
      <H2>{c("pandit.onboarding.title")}</H2>
      <Body>{c("pandit.onboarding.lead")}</Body>
      {state.status === "loading" ? <Loading label={c("pandit.onboarding.loading")} /> : null}
      {state.status === "error" ? <BigButton label={c("pandit.onboarding.retry")} onPress={reload} /> : null}
      {state.status === "ready"
        ? (() => {
            const items = buildOnboardingItems({ mustChangePassword, app, training: state.data.training, availability: state.data.availability });
            return (
              <>
                {items.map((item) => (
                  <View key={item.key} style={{ marginBottom: spacing.sm }}>
                    <Body>
                      {item.done ? "✓ " : "○ "}
                      {c(`pandit.onboarding.items.${item.key}`)}
                      {item.detail && item.detail.total > 0 ? ` (${c("pandit.onboarding.progress", item.detail)})` : ""}
                    </Body>
                    {!item.done && ITEM_ROUTE[item.key] ? <BigButton variant="secondary" label={c("pandit.onboarding.open")} onPress={() => go(router, ITEM_ROUTE[item.key]!)} /> : null}
                  </View>
                ))}
                {awaitingApproval(items) ? <Banner tone="info">{c("pandit.onboarding.awaiting")}</Banner> : null}
              </>
            );
          })()
        : null}
    </Card>
  );
}

/** No profile yet: pandit accounts come from the public hiring form (docs: not part of the app's sign-up). */
export function NoProfileCard() {
  const { c, locale } = useCat();
  const url = webLink(locale, "/become-a-pandit");
  const status = webLink(locale, "/become-a-pandit/status");
  return (
    <Card>
      <H2>{c("pandit.dashboard.noProfileTitle")}</H2>
      <Body>{c("pandit.dashboard.noProfileBody")}</Body>
      {url ? <BigButton label={c("pandit.dashboard.noProfileCta")} onPress={() => void Linking.openURL(url).catch(() => undefined)} /> : null}
      {status ? <BigButton variant="secondary" label={c("pandit.dashboard.noProfileStatus")} onPress={() => void Linking.openURL(status).catch(() => undefined)} /> : null}
    </Card>
  );
}
