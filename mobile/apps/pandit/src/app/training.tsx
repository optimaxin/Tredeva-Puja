import { Stack } from "expo-router";
import { useCallback, useMemo, useState } from "react";
import { Alert, Linking, Pressable, Text, View } from "react-native";
import { radii, spacing } from "@tredeva/shared";
import { useAuth, useTheme } from "@tredeva/app-kit";
import { panditApi, type PolicyView, type QuizQuestion, type QuizResult, type TrainingModuleView } from "../api";
import { ResourceView } from "../components/resource-view";
import { Banner, BigButton, Body, Card, H2, Pill, Screen } from "../components/ui";
import { useCat } from "../hooks/use-cat";
import { useResource } from "../hooks/use-resource";
import { formatDateTime, markdownToPlain } from "../lib/portal/format";
import { toAnswers, unansweredCount } from "../lib/portal/training";

type Api = ReturnType<typeof panditApi>;

/** /pandit/training: videos, quizzes and policy acknowledgments (required before approval). */
export default function TrainingScreen() {
  const { c } = useCat();
  const { send } = useAuth();
  const api = useMemo(() => panditApi(send), [send]);
  const load = useCallback(() => api.getTraining(), [api]);
  const { state, reload, refresh } = useResource(load);
  return (
    <Screen>
      <Stack.Screen options={{ title: c("pandit.training.title") }} />
      <Body muted>{c("pandit.training.lead")}</Body>
      <ResourceView state={state} reload={reload}>
        {(data) => (
          <>
            <Banner tone={data.prerequisitesMet ? "ok" : "info"}>{data.prerequisitesMet ? c("pandit.training.allDone") : c("pandit.training.notDone")}</Banner>
            <H2>{c("pandit.training.modules")}</H2>
            {data.modules.length === 0 ? <Body muted>{c("pandit.training.noModules")}</Body> : null}
            {data.modules.map((m) => (
              <ModuleCard key={m.id} module={m} api={api} onChanged={() => void refresh()} />
            ))}
            <H2>{c("pandit.training.policies")}</H2>
            {data.policies.length === 0 ? <Body muted>{c("pandit.training.noPolicies")}</Body> : null}
            {data.policies.map((p) => (
              <PolicyCard key={p.id} policy={p} api={api} onChanged={() => void refresh()} />
            ))}
          </>
        )}
      </ResourceView>
    </Screen>
  );
}

function ModuleCard({ module: m, api, onChanged }: { module: TrainingModuleView; api: Api; onChanged: () => void }) {
  const { c, err } = useCat();
  const theme = useTheme();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [quizOpen, setQuizOpen] = useState(false);

  async function markWatched() {
    setBusy(true);
    setError(null);
    try {
      await api.completeVideo(m.id);
      onChanged();
    } catch (e) {
      setError(err(e));
    } finally {
      setBusy(false);
    }
  }
  // No in-app video player module is installed: every video (direct file or external page) opens in the system viewer.
  async function openVideo() {
    try {
      await Linking.openURL(m.videoUrl);
    } catch {
      Alert.alert(c("identityErrors.UNKNOWN"));
    }
  }
  return (
    <Card>
      <Text style={{ color: theme.text, fontSize: 20, fontWeight: "700" }}>{m.title}</Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: spacing.sm, marginVertical: spacing.sm }}>
        {m.required ? <Pill>{c("pandit.training.required")}</Pill> : null}
        {m.videoCompleted ? <Pill tone="ok">{c("pandit.training.watched")}</Pill> : null}
        {m.quiz?.passed ? <Pill tone="ok">{c("pandit.training.quizPassed")}</Pill> : null}
      </View>
      {m.description ? <Body muted>{m.description}</Body> : null}
      <BigButton variant="secondary" label={c("pandit.training.openVideo")} onPress={() => void openVideo()} />
      {!m.videoCompleted ? <BigButton label={c("pandit.training.markWatched")} busy={busy} onPress={() => void markWatched()} /> : null}
      {error ? <Banner tone="error">{error}</Banner> : null}
      {m.quiz ? (
        <View style={{ borderTopWidth: 1, borderTopColor: theme.border, paddingTop: spacing.md, marginTop: spacing.sm }}>
          <Body>
            {c("pandit.training.quizMeta", { count: m.quiz.questionCount, pass: m.quiz.passPercent, attempts: m.quiz.attempts })}
            {m.quiz.bestScorePercent !== null ? ` ${c("pandit.training.bestScore", { score: m.quiz.bestScorePercent })}` : ""}
          </Body>
          {!quizOpen && !m.quiz.passed ? (
            <>
              <BigButton label={m.quiz.attempts > 0 ? c("pandit.training.retakeQuiz") : c("pandit.training.startQuiz")} disabled={!m.videoCompleted} onPress={() => setQuizOpen(true)} />
              {!m.videoCompleted ? <Body muted>{c("pandit.training.watchFirst")}</Body> : null}
            </>
          ) : null}
          {quizOpen ? (
            <Quiz
              moduleId={m.id}
              api={api}
              onDone={() => {
                setQuizOpen(false);
                onChanged();
              }}
            />
          ) : null}
        </View>
      ) : null}
    </Card>
  );
}

function Quiz({ moduleId, api, onDone }: { moduleId: string; api: Api; onDone: () => void }) {
  const { c, err } = useCat();
  const theme = useTheme();
  const load = useCallback(() => api.getQuiz(moduleId), [api, moduleId]);
  const { state, reload } = useResource<QuizQuestion[]>(load);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [result, setResult] = useState<QuizResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  return (
    <ResourceView state={state} reload={reload}>
      {(questions) => {
        if (result) {
          return (
            <>
              <Banner tone={result.passed ? "ok" : "info"}>{result.passed ? c("pandit.training.resultPassed", { score: result.scorePercent }) : c("pandit.training.resultFailed", { score: result.scorePercent })}</Banner>
              <BigButton label={c("pandit.training.close")} onPress={onDone} />
            </>
          );
        }
        const left = unansweredCount(questions, answers);
        async function submit() {
          if (left > 0) return;
          setBusy(true);
          setError(null);
          try {
            setResult(await api.submitQuiz(moduleId, toAnswers(answers)));
          } catch (e) {
            setError(err(e));
          } finally {
            setBusy(false);
          }
        }
        return (
          <>
            {questions.map((q, i) => (
              <View key={q.id} style={{ marginBottom: spacing.lg }}>
                <Text style={{ color: theme.text, fontSize: 18, fontWeight: "700", marginBottom: spacing.sm }}>
                  {i + 1}. {q.text}
                </Text>
                {q.options.map((option, idx) => {
                  const on = answers[q.id] === idx;
                  return (
                    <Pressable
                      key={idx}
                      accessibilityRole="radio"
                      accessibilityState={{ selected: on }}
                      onPress={() => setAnswers((a) => ({ ...a, [q.id]: idx }))}
                      style={{ minHeight: 56, justifyContent: "center", borderWidth: 1, borderColor: on ? theme.primary : theme.border, backgroundColor: on ? theme.surface : "transparent", borderRadius: radii.md, paddingHorizontal: spacing.lg, marginBottom: spacing.sm }}
                    >
                      <Text style={{ color: theme.text, fontSize: 17 }}>
                        {on ? "◉ " : "○ "}
                        {option}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            ))}
            {error ? <Banner tone="error">{error}</Banner> : null}
            <BigButton label={busy ? c("pandit.training.submitting") : c("pandit.training.submitQuiz")} busy={busy} disabled={left > 0} onPress={() => void submit()} />
            {left > 0 ? <Body muted>{c("pandit.training.unanswered", { count: left })}</Body> : null}
          </>
        );
      }}
    </ResourceView>
  );
}

function PolicyCard({ policy, api, onChanged }: { policy: PolicyView; api: Api; onChanged: () => void }) {
  const { c, err, locale } = useCat();
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  async function acknowledge() {
    setBusy(true);
    setError(null);
    try {
      await api.acknowledgePolicy(policy.id);
      setMessage(c("pandit.training.ackDone"));
      onChanged();
    } catch (e) {
      setError(err(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card>
      <Text style={{ color: theme.text, fontSize: 20, fontWeight: "700" }}>
        {policy.title} <Text style={{ color: theme.textMuted, fontSize: 14 }}>v{policy.version}</Text>
      </Text>
      <View style={{ marginVertical: spacing.sm }}>
        {policy.acknowledgedAt ? <Pill tone="ok">{c("pandit.training.acknowledgedOn", { date: formatDateTime(policy.acknowledgedAt, locale) })}</Pill> : policy.required ? <Pill tone="warn">{c("pandit.training.ackRequired")}</Pill> : null}
      </View>
      <BigButton variant="secondary" label={c("pandit.training.readPolicy")} onPress={() => setOpen((v) => !v)} />
      {open ? <Body>{markdownToPlain(policy.bodyMarkdown)}</Body> : null}
      {!policy.acknowledgedAt ? (
        <>
          <Body muted>{c("pandit.training.ackNotice")}</Body>
          <BigButton label={c("pandit.training.acknowledge")} busy={busy} onPress={() => void acknowledge()} />
        </>
      ) : null}
      {error ? <Banner tone="error">{error}</Banner> : null}
      {message ? <Banner tone="ok">{message}</Banner> : null}
    </Card>
  );
}
