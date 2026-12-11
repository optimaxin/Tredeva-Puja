import { useState } from "react";
import { View } from "react-native";
import { isApiError } from "@tredeva/shared";
import { Badge, Body, Button, Card, Empty, ErrorState, Field, Loading, Row, Screen } from "../../components/ui";
import { ConfirmPanel, Picker, SuccessNote } from "../../components/account-ui";
import { ScreenTitle, useAccountApi, useTA } from "../../hooks/use-account";
import { errorMessage, useQuery } from "../../hooks/use-customer";
import { space, useDesign } from "../../lib/design";
import { FAMILY_LIMITS, FAMILY_RELATIONS, MAX_FAMILY_MEMBERS, type FamilyMember, type FamilyRelation } from "../../lib/types-account";
import {
  emptyFamilyForm, familyToForm, fieldErrorsFromDetails, todayIso, toFamilyMemberInput, validateFamilyForm,
  type FamilyFormErrors, type FamilyFormValues,
} from "../../lib/validation-account";

type Mode = { kind: "list" } | { kind: "add" } | { kind: "edit"; member: FamilyMember };

/** Family members: list, add, edit, delete (max 30). Parity with the web FamilyManager. */
export default function Family() {
  const api = useAccountApi();
  const { t, locale } = useTA();
  const list = useQuery(() => api.family.list(), [api]);
  const [mode, setMode] = useState<Mode>({ kind: "list" });
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const title = <ScreenTitle title={t("account.family.title")} />;

  async function save(input: ReturnType<typeof toFamilyMemberInput>) {
    if (mode.kind === "edit") {
      await api.family.update(mode.member.id, input);
      setNotice(t("account.family.updated"));
    } else {
      await api.family.create(input);
      setNotice(t("account.family.created"));
    }
    list.reload();
    setMode({ kind: "list" });
  }
  async function remove(id: string) {
    setBusyId(id);
    setNotice(null);
    setActionError(null);
    try {
      await api.family.remove(id);
      setConfirmId(null);
      list.reload();
      setNotice(t("account.family.deleted"));
    } catch (e) {
      setActionError(e);
    } finally {
      setBusyId(null);
    }
  }

  if (list.loading && !list.data) return <Screen>{title}<Loading label={t("account.common.loading")} /></Screen>;
  if (!list.data) return <Screen>{title}<ErrorState message={`${t("account.family.loadError")} ${errorMessage(t, list.error)}`} onRetry={list.reload} /></Screen>;
  const items = list.data;
  const atLimit = items.length >= MAX_FAMILY_MEMBERS;
  const dob = (v: string) => new Intl.DateTimeFormat(locale === "hi" ? "hi-IN" : "en-IN", { dateStyle: "long", timeZone: "UTC" }).format(new Date(`${v}T00:00:00Z`));

  return (
    <Screen>
      {title}
      <Body>{t("account.family.count", { count: items.length, max: MAX_FAMILY_MEMBERS })}</Body>
      {mode.kind === "list" ? <Button title={t("account.family.add")} disabled={atLimit} reason={t("account.family.limitReached", { max: MAX_FAMILY_MEMBERS })} onPress={() => { setNotice(null); setActionError(null); setConfirmId(null); setMode({ kind: "add" }); }} /> : null}
      <SuccessNote message={notice} />
      {actionError ? <ErrorState message={errorMessage(t, actionError)} /> : null}

      {mode.kind === "add" ? <FamilyForm key="add" mode="add" initial={emptyFamilyForm()} onSubmit={save} onCancel={() => setMode({ kind: "list" })} /> : null}
      {mode.kind === "edit" ? <FamilyForm key={mode.member.id} mode="edit" initial={familyToForm(mode.member)} onSubmit={save} onCancel={() => setMode({ kind: "list" })} /> : null}

      {items.length === 0 && mode.kind === "list" ? <Empty title={t("account.family.emptyTitle")} body={t("account.family.emptyBody")} /> : null}
      {items.map((m) => {
        const busy = busyId === m.id;
        return (
          <Card key={m.id}>
            <Row wrap>
              <View style={{ flex: 1 }}><Body bold>{m.name}</Body></View>
              <Badge title={t(`account.family.relations.${m.relation}`)} tone="info" />
            </Row>
            {m.gotra ? <Body small>{t("account.family.gotra", { value: m.gotra })}</Body> : null}
            {m.nakshatra ? <Body small>{t("account.family.nakshatra", { value: m.nakshatra })}</Body> : null}
            {m.dateOfBirth ? <Body small>{t("account.family.dateOfBirth", { value: dob(m.dateOfBirth) })}</Body> : null}
            {confirmId === m.id ? (
              <ConfirmPanel question={t("account.family.deleteQuestion", { name: m.name })} confirmTitle={t("account.family.deleteConfirm")} keepTitle={t("account.family.deleteKeep")} busy={busy} onConfirm={() => void remove(m.id)} onKeep={() => setConfirmId(null)} />
            ) : (
              <View style={{ gap: space.sm }}>
                <Button variant="secondary" title={t("account.common.edit")} disabled={busy || mode.kind !== "list"} onPress={() => { setNotice(null); setActionError(null); setConfirmId(null); setMode({ kind: "edit", member: m }); }} />
                <Button variant="danger" title={t("account.common.delete")} disabled={busy || mode.kind !== "list"} onPress={() => { setNotice(null); setActionError(null); setConfirmId(m.id); }} />
              </View>
            )}
          </Card>
        );
      })}
    </Screen>
  );
}

function FamilyForm({ mode, initial, onSubmit, onCancel }: { mode: "add" | "edit"; initial: FamilyFormValues; onSubmit: (i: ReturnType<typeof toFamilyMemberInput>) => Promise<void>; onCancel: () => void }) {
  const { t } = useTA();
  const { c } = useDesign();
  const [values, setValues] = useState(initial);
  const [errors, setErrors] = useState<FamilyFormErrors>({});
  const [serverErrors, setServerErrors] = useState<Partial<Record<string, string>>>({});
  const [failure, setFailure] = useState<unknown>(null);
  const [fixText, setFixText] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const set = <K extends keyof FamilyFormValues>(k: K, v: FamilyFormValues[K]) => {
    setValues((p) => ({ ...p, [k]: v }));
    setErrors((p) => ({ ...p, [k]: undefined }));
    setServerErrors((p) => ({ ...p, [k]: undefined }));
  };
  const errorFor = (k: keyof FamilyFormValues) => (errors[k] ? t(`account.family.form.errors.${errors[k]}`) : serverErrors[k]);
  const err = (k: keyof FamilyFormValues) => (errorFor(k) ? <Body small style={{ color: c.error }}>{errorFor(k)}</Body> : null);

  async function submit() {
    setFailure(null);
    setFixText(false);
    const found = validateFamilyForm(values);
    setErrors(found);
    if (Object.keys(found).length > 0) { setFixText(true); return; }
    setSubmitting(true);
    try {
      await onSubmit(toFamilyMemberInput(values));
    } catch (e) {
      setFailure(e);
      if (isApiError(e) && e.code === "VALIDATION_ERROR") {
        const fields = fieldErrorsFromDetails(e.details);
        setServerErrors(Object.fromEntries(Object.entries(fields).filter(([k]) => ["name", "relation", "gotra", "dateOfBirth", "nakshatra"].includes(k))));
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Card style={{ gap: space.md }}>
      <Body bold>{t(mode === "add" ? "account.family.form.addTitle" : "account.family.form.editTitle")}</Body>
      <Body small muted>{t("account.common.required")}</Body>
      <Field label={t("account.family.form.name")} value={values.name} onChangeText={(v) => set("name", v)} maxLength={FAMILY_LIMITS.name + 20} />
      {err("name")}
      <Picker<FamilyRelation>
        label={t("account.family.form.relation")}
        value={values.relation}
        options={FAMILY_RELATIONS}
        placeholder={t("account.common.choose")}
        display={(r) => t(`account.family.relations.${r}`)}
        onChange={(r) => set("relation", r)}
        error={errorFor("relation")}
      />
      <Field label={t("account.family.form.gotra")} value={values.gotra} onChangeText={(v) => set("gotra", v)} />
      <Body small muted>{t("account.family.form.gotraHint")}</Body>
      {err("gotra")}
      {/* No date-picker module is installed: the web's date input becomes a YYYY-MM-DD field with the same validation. */}
      <Field label={`${t("account.family.form.dateOfBirth")} (YYYY-MM-DD, max ${todayIso()})`} value={values.dateOfBirth} onChangeText={(v) => set("dateOfBirth", v.trim())} keyboardType="numbers-and-punctuation" maxLength={10} placeholder="YYYY-MM-DD" />
      {err("dateOfBirth")}
      <Field label={t("account.family.form.nakshatra")} value={values.nakshatra} onChangeText={(v) => set("nakshatra", v)} />
      {err("nakshatra")}
      {fixText ? <Body small style={{ color: c.error }}>{t("account.common.fixErrors")}</Body> : null}
      {failure ? <ErrorState message={errorMessage(t, failure)} /> : null}
      <Button title={t(mode === "add" ? "account.family.form.submitAdd" : "account.family.form.submitEdit")} busy={submitting} onPress={() => void submit()} />
      <Button variant="secondary" title={t("account.common.cancel")} disabled={submitting} onPress={onCancel} />
    </Card>
  );
}
