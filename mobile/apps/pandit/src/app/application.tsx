import * as Location from "expo-location";
import { Stack, useRouter } from "expo-router";
import { useCallback, useMemo, useState, type ReactNode } from "react";
import { Pressable, Text } from "react-native";
import { isApiError, radii, spacing } from "@tredeva/shared";
import { useAuth, useTheme } from "@tredeva/app-kit";
import { panditApi, type DocumentSummary, type Gender, type PanditApplication } from "../api";
import { BankForm } from "../components/bank-form";
import { DocumentUploader } from "../components/document-uploader";
import { Chip, ChipRow, Field } from "../components/forms";
import { ResourceView } from "../components/resource-view";
import { Banner, BigButton, Body, Card, H2, Screen } from "../components/ui";
import { NoProfileCard } from "../components/application-status";
import { useCat } from "../hooks/use-cat";
import { useResource } from "../hooks/use-resource";
import {
  areaFromApp,
  areaPayload,
  computeMissing,
  educationFromApp,
  educationPayload,
  firstIncompleteStep,
  hasErrors,
  identityPayload,
  isEditable,
  normaliseMissing,
  personalFromApp,
  personalPayload,
  STEP_FOR_ITEM,
  validateArea,
  validateEducation,
  validateExpertise,
  validateIdentity,
  validatePersonal,
  WIZARD_STEPS,
  type AreaValues,
  type ChecklistKey,
  type EducationValues,
  type IdentityValues,
  type PersonalValues,
  type WizardStep,
} from "../lib/portal/application";
import { LANGUAGES, LIMITS, SPECIALIZATIONS } from "../lib/portal/constants";
import { useStrings } from "../strings";

/** /pandit/apply: the application wizard (7 steps, saved as you go) for a `pending` application. */
export default function ApplicationScreen() {
  const { c } = useCat();
  const { send } = useAuth();
  const api = useMemo(() => panditApi(send), [send]);
  const load = useCallback(async () => {
    try {
      return await api.getApplication();
    } catch (e) {
      if (isApiError(e) && e.code === "APPLICATION_NOT_FOUND") return null;
      throw e;
    }
  }, [api]);
  const { state, reload } = useResource(load);
  return (
    <Screen>
      <Stack.Screen options={{ title: c("pandit.apply.title") }} />
      <Body muted>{c("pandit.apply.lead")}</Body>
      <ResourceView state={state} reload={reload}>
        {(app) => (app === null ? <NoProfileCard /> : <Wizard initial={app} />)}
      </ResourceView>
    </Screen>
  );
}

type StepProps = {
  app: PanditApplication;
  api: ReturnType<typeof panditApi>;
  onSaved: (app: PanditApplication) => void;
  onBack?: () => void;
  onDocuments: { uploaded: (d: DocumentSummary) => void; deleted: (id: string) => void };
};

function Wizard({ initial }: { initial: PanditApplication }) {
  const { c } = useCat();
  const router = useRouter();
  const theme = useTheme();
  const { send } = useAuth();
  const api = useMemo(() => panditApi(send), [send]);
  const [app, setApp] = useState(initial);
  const [step, setStep] = useState<WizardStep>(() => firstIncompleteStep(initial));
  const index = WIZARD_STEPS.indexOf(step);

  if (!isEditable(app.status)) {
    return (
      <Card>
        <H2>{c("pandit.apply.locked.title")}</H2>
        <Body>{c("pandit.apply.locked.body")}</Body>
        <BigButton label={c("pandit.apply.locked.back")} onPress={() => router.back()} />
      </Card>
    );
  }
  const onDocuments = {
    uploaded: (doc: DocumentSummary) =>
      // single-document kinds are replaced by the API
      setApp((a) => ({ ...a, documents: [...a.documents.filter((d) => !(d.kind === doc.kind && ["photo", "aadhaar", "pan"].includes(doc.kind))), doc] })),
    deleted: (id: string) => setApp((a) => ({ ...a, documents: a.documents.filter((d) => d.id !== id) })),
  };
  const missing = computeMissing(app);
  const advance = (next: PanditApplication) => {
    setApp(next);
    setStep(WIZARD_STEPS[Math.min(index + 1, WIZARD_STEPS.length - 1)]!);
  };
  const back = index > 0 ? () => setStep(WIZARD_STEPS[index - 1]!) : undefined;
  const props: StepProps = { app, api, onSaved: advance, onBack: back, onDocuments };

  return (
    <>
      <ChipRow>
        {WIZARD_STEPS.map((s) => {
          const done = s !== "review" && !missing.some((k) => STEP_FOR_ITEM[k] === s);
          return <Chip key={s} label={`${done ? "✓ " : ""}${c(`pandit.apply.steps.${s}`)}`} selected={s === step} onPress={() => setStep(s)} />;
        })}
      </ChipRow>
      <Text style={{ color: theme.textMuted, fontSize: 14, marginBottom: spacing.sm }}>{c("pandit.apply.stepCount", { n: index + 1, total: WIZARD_STEPS.length })}</Text>
      <H2>{c(`pandit.apply.steps.${step}`)}</H2>
      {step === "personal" ? <PersonalStep {...props} /> : null}
      {step === "identity" ? <IdentityStep {...props} /> : null}
      {step === "experience" ? <ExperienceStep {...props} /> : null}
      {step === "expertise" ? <ExpertiseStep {...props} /> : null}
      {step === "area" ? <AreaStep {...props} /> : null}
      {step === "bank" ? (
        <StepFrame onBack={back}>
          <BankForm app={app} nextLabel={c("pandit.apply.next")} onSaved={advance} />
        </StepFrame>
      ) : null}
      {step === "review" ? <ReviewStep {...props} onJump={setStep} /> : null}
    </>
  );
}

function StepFrame({ children, onBack }: { children: ReactNode; onBack?: () => void }) {
  const { c } = useCat();
  return (
    <>
      {children}
      {onBack ? <BigButton variant="secondary" label={c("pandit.apply.back")} onPress={onBack} /> : null}
    </>
  );
}

/** Runs one save: busy + error state, resolves with the value or null. */
function useSave() {
  const { err } = useCat();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async <T,>(fn: () => Promise<T>): Promise<T | null> => {
    setBusy(true);
    setError(null);
    try {
      return await fn();
    } catch (e) {
      setError(err(e));
      return null;
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run };
}

const ferr = (c: (k: string) => string, e: Record<string, string | undefined>, key: string) => (e[key] ? c(`pandit.apply.errors.${e[key]}`) : null);

function PersonalStep({ app, api, onSaved, onBack, onDocuments }: StepProps) {
  const { c } = useCat();
  const [v, setV] = useState<PersonalValues>(() => personalFromApp(app));
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const { busy, error, run } = useSave();
  const genders: { id: "" | Gender; key: string }[] = [
    { id: "", key: "genderNone" },
    { id: "male", key: "male" },
    { id: "female", key: "female" },
    { id: "other", key: "other" },
  ];
  async function save() {
    const e = validatePersonal(v);
    setErrors(e);
    if (hasErrors(e)) return;
    const next = await run(() => api.updateApplication(personalPayload(v)));
    if (next) onSaved(next);
  }
  return (
    <StepFrame onBack={onBack}>
      <Field label={c("pandit.apply.personal.fullName")} value={v.fullName} onChangeText={(x) => setV({ ...v, fullName: x })} error={ferr(c, errors, "fullName")} required autoCapitalize="sentences" maxLength={LIMITS.fullName + 20} />
      <Field label={`${c("pandit.apply.personal.dateOfBirth")} (YYYY-MM-DD)`} value={v.dateOfBirth} onChangeText={(x) => setV({ ...v, dateOfBirth: x })} error={ferr(c, errors, "dateOfBirth")} hint={c("pandit.apply.personal.dateOfBirthHint")} required keyboardType="numbers-and-punctuation" maxLength={10} />
      <Body>{c("pandit.apply.personal.gender")}</Body>
      <ChipRow>
        {genders.map((g) => (
          <Chip key={g.id || "none"} label={c(`pandit.apply.personal.${g.key}`)} selected={v.gender === g.id} onPress={() => setV({ ...v, gender: g.id })} />
        ))}
      </ChipRow>
      <Field label={c("pandit.apply.personal.bio")} value={v.bio} onChangeText={(x) => setV({ ...v, bio: x })} error={ferr(c, errors, "bio")} hint={c("pandit.apply.personal.bioHint")} multiline autoCapitalize="sentences" maxLength={LIMITS.bio + 50} />
      <DocumentUploader kind="photo" documents={app.documents} onUploaded={onDocuments.uploaded} onDeleted={onDocuments.deleted} />
      {error ? <Banner tone="error">{error}</Banner> : null}
      <BigButton label={busy ? c("pandit.apply.saving") : c("pandit.apply.next")} busy={busy} onPress={() => void save()} />
    </StepFrame>
  );
}

function IdentityStep({ app, api, onSaved, onBack, onDocuments }: StepProps) {
  const { c } = useCat();
  const [v, setV] = useState<IdentityValues>({ aadhaarNumber: "", panNumber: "" });
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const { busy, error, run } = useSave();
  async function save() {
    const e = validateIdentity(v, { aadhaarProvided: app.aadhaarProvided, panProvided: app.panLast4 !== null });
    setErrors(e);
    if (hasErrors(e)) return;
    const payload = identityPayload(v);
    // Numbers already saved and nothing new typed: nothing to send.
    if (Object.keys(payload).length === 0) return onSaved(app);
    const next = await run(() => api.updateApplication(payload));
    if (next) onSaved(next);
  }
  return (
    <StepFrame onBack={onBack}>
      <Body muted>{c("pandit.apply.identity.privacy")}</Body>
      <Field label={c("pandit.apply.identity.aadhaarNumber")} value={v.aadhaarNumber} onChangeText={(x) => setV({ ...v, aadhaarNumber: x })} error={ferr(c, errors, "aadhaarNumber")} required={!app.aadhaarProvided} hint={app.aadhaarProvided ? c("pandit.apply.identity.aadhaarSaved") : c("pandit.apply.identity.aadhaarHint")} keyboardType="number-pad" maxLength={14} />
      <DocumentUploader kind="aadhaar" documents={app.documents} onUploaded={onDocuments.uploaded} onDeleted={onDocuments.deleted} />
      <Field label={c("pandit.apply.identity.panNumber")} value={v.panNumber} onChangeText={(x) => setV({ ...v, panNumber: x.toUpperCase() })} error={ferr(c, errors, "panNumber")} required={app.panLast4 === null} hint={app.panLast4 ? c("pandit.apply.identity.panSaved", { last4: app.panLast4 }) : c("pandit.apply.identity.panHint")} autoCapitalize="characters" maxLength={10} />
      <DocumentUploader kind="pan" documents={app.documents} onUploaded={onDocuments.uploaded} onDeleted={onDocuments.deleted} />
      {error ? <Banner tone="error">{error}</Banner> : null}
      <BigButton label={busy ? c("pandit.apply.saving") : c("pandit.apply.next")} busy={busy} onPress={() => void save()} />
    </StepFrame>
  );
}

function ExperienceStep({ app, api, onSaved, onBack, onDocuments }: StepProps) {
  const { c } = useCat();
  const [v, setV] = useState<EducationValues>(() => {
    const init = educationFromApp(app);
    return init.entries.length === 0 ? { ...init, entries: [{ degree: "", institution: "", year: "" }] } : init;
  });
  const [result, setResult] = useState<ReturnType<typeof validateEducation> | null>(null);
  const { busy, error, run } = useSave();
  async function save() {
    const r = validateEducation(v);
    setResult(r);
    if (hasErrors(r.fields) || r.entries.some(hasErrors)) return;
    const next = await run(() => api.updateApplication(educationPayload(v)));
    if (next) onSaved(next);
  }
  const setEntry = (i: number, patch: Partial<EducationValues["entries"][number]>) => setV({ ...v, entries: v.entries.map((e, n) => (n === i ? { ...e, ...patch } : e)) });
  return (
    <StepFrame onBack={onBack}>
      <Body style={{ fontWeight: "700" }}>{c("pandit.apply.experience.educationTitle")}</Body>
      {result?.fields.entries ? <Banner tone="error">{c(`pandit.apply.errors.${result.fields.entries}`)}</Banner> : null}
      {v.entries.map((entry, i) => {
        const e = result?.entries[i] ?? {};
        return (
          <Card key={i}>
            <Field label={c("pandit.apply.experience.degree")} value={entry.degree} onChangeText={(x) => setEntry(i, { degree: x })} error={ferr(c, e, "degree")} required autoCapitalize="sentences" />
            <Field label={c("pandit.apply.experience.institution")} value={entry.institution} onChangeText={(x) => setEntry(i, { institution: x })} error={ferr(c, e, "institution")} required autoCapitalize="sentences" />
            <Field label={c("pandit.apply.experience.year")} value={entry.year} onChangeText={(x) => setEntry(i, { year: x })} error={ferr(c, e, "year")} required keyboardType="number-pad" maxLength={4} />
            {v.entries.length > 1 ? <BigButton variant="secondary" label={c("pandit.apply.experience.removeEntry")} onPress={() => setV({ ...v, entries: v.entries.filter((_, n) => n !== i) })} /> : null}
          </Card>
        );
      })}
      {v.entries.length < LIMITS.education ? <BigButton variant="secondary" label={c("pandit.apply.experience.addEntry")} onPress={() => setV({ ...v, entries: [...v.entries, { degree: "", institution: "", year: "" }] })} /> : null}
      <Field label={c("pandit.apply.experience.years")} value={v.experienceYears} onChangeText={(x) => setV({ ...v, experienceYears: x })} error={ferr(c, result?.fields ?? {}, "experienceYears")} hint={c("pandit.apply.experience.yearsHint")} required keyboardType="number-pad" maxLength={2} />
      <DocumentUploader kind="education" documents={app.documents} onUploaded={onDocuments.uploaded} onDeleted={onDocuments.deleted} />
      <DocumentUploader kind="experience" documents={app.documents} onUploaded={onDocuments.uploaded} onDeleted={onDocuments.deleted} />
      {error ? <Banner tone="error">{error}</Banner> : null}
      <BigButton label={busy ? c("pandit.apply.saving") : c("pandit.apply.next")} busy={busy} onPress={() => void save()} />
    </StepFrame>
  );
}

function ExpertiseStep({ app, api, onSaved, onBack }: StepProps) {
  const { c } = useCat();
  const [specs, setSpecs] = useState<string[]>(app.specializations);
  const [langs, setLangs] = useState<string[]>(app.languages);
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const { busy, error, run } = useSave();
  const toggle = (list: string[], set: (v: string[]) => void, id: string) => set(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  async function save() {
    const e = validateExpertise({ specializations: specs, languages: langs });
    setErrors(e);
    if (hasErrors(e)) return;
    const next = await run(() => api.updateApplication({ specializations: specs, languages: langs }));
    if (next) onSaved(next);
  }
  return (
    <StepFrame onBack={onBack}>
      <Body style={{ fontWeight: "700" }}>{c("pandit.apply.expertise.specializations")}</Body>
      <Body muted>{c("pandit.apply.expertise.specializationsHint")}</Body>
      <ChipRow>
        {SPECIALIZATIONS.map((s) => (
          <Chip key={s} label={c(`pandit.constants.specializations.${s}`)} selected={specs.includes(s)} onPress={() => toggle(specs, setSpecs, s)} />
        ))}
      </ChipRow>
      {errors.specializations ? <Banner tone="error">{c(`pandit.apply.errors.${errors.specializations}`)}</Banner> : null}
      <Body style={{ fontWeight: "700", marginTop: spacing.md }}>{c("pandit.apply.expertise.languages")}</Body>
      <Body muted>{c("pandit.apply.expertise.languagesHint")}</Body>
      <ChipRow>
        {LANGUAGES.map((l) => (
          <Chip key={l} label={c(`pandit.constants.languages.${l}`)} selected={langs.includes(l)} onPress={() => toggle(langs, setLangs, l)} />
        ))}
      </ChipRow>
      {errors.languages ? <Banner tone="error">{c(`pandit.apply.errors.${errors.languages}`)}</Banner> : null}
      {error ? <Banner tone="error">{error}</Banner> : null}
      <BigButton label={busy ? c("pandit.apply.saving") : c("pandit.apply.next")} busy={busy} onPress={() => void save()} />
    </StepFrame>
  );
}

function AreaStep({ app, api, onSaved, onBack }: StepProps) {
  const { c } = useCat();
  const { t } = useStrings();
  const [v, setV] = useState<AreaValues>(() => areaFromApp(app));
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [locError, setLocError] = useState(false);
  const [locBusy, setLocBusy] = useState(false);
  const { busy, error, run } = useSave();
  // No map component is installed: the service-area centre comes from the phone's location or typed coordinates.
  async function useMyLocation() {
    setLocBusy(true);
    setLocError(false);
    try {
      const perm = await Location.requestForegroundPermissionsAsync();
      if (!perm.granted) throw new Error("denied");
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      setV((s) => ({ ...s, latitude: Number(pos.coords.latitude.toFixed(6)), longitude: Number(pos.coords.longitude.toFixed(6)) }));
    } catch {
      setLocError(true);
    } finally {
      setLocBusy(false);
    }
  }
  const num = (s: string): number | null => {
    const n = Number(s.trim());
    return s.trim() !== "" && Number.isFinite(n) ? n : null;
  };
  async function save() {
    const e = validateArea(v);
    setErrors(e);
    if (hasErrors(e)) return;
    const next = await run(() => api.updateApplication(areaPayload(v)));
    if (next) onSaved(next);
  }
  return (
    <StepFrame onBack={onBack}>
      <Body muted>{c("pandit.apply.area.intro")}</Body>
      <BigButton variant="secondary" label={t("useMyLocation")} busy={locBusy} onPress={() => void useMyLocation()} />
      {locError ? <Banner tone="error">{t("locationFailed")}</Banner> : null}
      <Field label={c("pandit.apply.area.latitude")} value={v.latitude === null ? "" : String(v.latitude)} onChangeText={(x) => setV({ ...v, latitude: num(x) })} keyboardType="numbers-and-punctuation" />
      <Field label={c("pandit.apply.area.longitude")} value={v.longitude === null ? "" : String(v.longitude)} onChangeText={(x) => setV({ ...v, longitude: num(x) })} keyboardType="numbers-and-punctuation" />
      {errors.location ? <Banner tone="error">{c("pandit.apply.errors.pinRequired")}</Banner> : null}
      {v.latitude !== null && v.longitude !== null ? <Body muted>{c("pandit.apply.area.pinSet", { lat: v.latitude, lng: v.longitude })}</Body> : null}
      <Field label={c("pandit.apply.area.radius")} value={v.radiusKm} onChangeText={(x) => setV({ ...v, radiusKm: x })} error={ferr(c, errors, "radiusKm")} hint={c("pandit.apply.area.radiusHint")} required keyboardType="number-pad" maxLength={3} />
      <Field label={c("pandit.apply.area.addressText")} value={v.addressText} onChangeText={(x) => setV({ ...v, addressText: x })} error={ferr(c, errors, "addressText")} hint={c("pandit.apply.area.addressTextHint")} autoCapitalize="sentences" maxLength={LIMITS.serviceAddressText + 20} />
      {error ? <Banner tone="error">{error}</Banner> : null}
      <BigButton label={busy ? c("pandit.apply.saving") : c("pandit.apply.next")} busy={busy} onPress={() => void save()} />
    </StepFrame>
  );
}

function ReviewStep({ app, api, onSaved, onBack, onJump }: StepProps & { onJump: (s: WizardStep) => void }) {
  const { c, err } = useCat();
  const router = useRouter();
  const theme = useTheme();
  const [highlight, setHighlight] = useState<ChecklistKey[]>([]);
  const [unknown, setUnknown] = useState<string[]>([]);
  const missing = computeMissing(app);
  const items = Object.keys(STEP_FOR_ITEM) as ChecklistKey[];

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function submit() {
    setUnknown([]);
    setHighlight([]);
    setError(null);
    setBusy(true);
    try {
      const next = await api.submitApplication();
      onSaved(next);
      router.replace("/(tabs)" as never);
    } catch (e) {
      if (isApiError(e) && e.code === "APPLICATION_INCOMPLETE") {
        // The server's own checklist wins: point at the steps it names (unknown names are shown verbatim).
        const raw = (e.details as { missing?: unknown } | undefined)?.missing;
        const { keys, unknown: u } = normaliseMissing(Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string") : []);
        setHighlight(keys);
        setUnknown(u);
      } else if (isApiError(e) && e.code === "APPLICATION_LOCKED") {
        // The review team changed the state under us: reload what is true now.
        const fresh = await api.getApplication().catch(() => null);
        if (fresh) onSaved(fresh);
      } else {
        setError(err(e));
      }
    } finally {
      setBusy(false);
    }
  }
  const serverDisagrees = highlight.length > 0 && missing.length === 0;
  return (
    <StepFrame onBack={onBack}>
      <Body muted>{c("pandit.apply.review.intro")}</Body>
      {items.map((key) => {
        const isMissing = missing.includes(key);
        return (
          <Pressable key={key} accessibilityRole="button" onPress={() => onJump(STEP_FOR_ITEM[key])} style={{ minHeight: 52, flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderWidth: 1, borderColor: isMissing || highlight.includes(key) ? theme.danger : theme.border, borderRadius: radii.md, paddingHorizontal: spacing.lg, marginBottom: spacing.sm }}>
            <Text style={{ color: theme.text, fontSize: 17, flex: 1 }}>
              {isMissing ? "○ " : "✓ "}
              {c(`pandit.apply.review.items.${key}`)}
            </Text>
            <Text style={{ color: isMissing ? theme.danger : "#166534", fontSize: 15 }}>{isMissing ? c("pandit.apply.review.fix") : c("pandit.apply.review.done")}</Text>
          </Pressable>
        );
      })}
      {unknown.length > 0 ? <Banner tone="error">{c("pandit.apply.review.serverMissing", { items: unknown.join(", ") })}</Banner> : null}
      {serverDisagrees ? <Banner tone="error">{c("pandit.apply.review.serverDisagrees")}</Banner> : null}
      <Body muted>{c("pandit.apply.review.lockNotice")}</Body>
      {error ? <Banner tone="error">{error}</Banner> : null}
      <BigButton label={busy ? c("pandit.apply.review.submitting") : c("pandit.apply.review.submit")} busy={busy} disabled={missing.length > 0} onPress={() => void submit()} />
      {missing.length > 0 ? <Body muted>{c("pandit.apply.review.missing")}: {missing.length}</Body> : null}
    </StepFrame>
  );
}
