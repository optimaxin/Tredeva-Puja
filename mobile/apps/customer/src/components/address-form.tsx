import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { isApiError } from "@tredeva/shared";
import { Body, Button, Card, Chip, ErrorState, Field, Row } from "./ui";
import { InfoPanel, Picker } from "./account-ui";
import { space, useDesign } from "../lib/design";
import { errorMessage } from "../hooks/use-customer";
import { useAccountApi, useTA } from "../hooks/use-account";
import { INDIA_STATES } from "../lib/india-states";
import { ADDRESS_LIMITS, PINCODE_PATTERN, type AddressPayload, type PincodeInfo } from "../lib/types-account";
import {
  CANONICAL_LABEL, canGeocode, fieldErrorsFromDetails, labelKindOf, parseCoordinate, roundCoordinate, toAddressInput,
  validateAddressForm, type AddressErrorKey, type AddressFormErrors, type AddressFormField, type AddressFormValues, type LabelKind,
} from "../lib/validation-account";

/** Wait for the user to stop typing before spending a geocode lookup (web: 900 ms). */
const LOOKUP_DEBOUNCE_MS = 900;
type PinSource = "none" | "auto" | "manual";
type PincodeStatus = "idle" | "looking" | "ok" | "notFound" | "unavailable";
type LookupStatus = "idle" | "looking" | "found" | "approximate" | "notFound" | "unavailable";
const FORM_FIELDS: readonly AddressFormField[] = ["label", "line1", "line2", "landmark", "city", "state", "pincode", "latitude", "longitude", "isDefault"];

/**
 * Add / edit address, ported from the web AddressForm: Home/Office/Other label, PIN lookup (state + city choices),
 * the same validation, automatic geocoding of the address into a saved pin, and manual coordinates. There is no map
 * widget on mobile (no map module is installed): the pin is found automatically or typed.
 */
export function AddressForm({
  mode, initial, onSubmit, onCancel,
}: { mode: "add" | "edit"; initial: AddressFormValues; onSubmit: (input: AddressPayload) => Promise<void>; onCancel: () => void }) {
  const api = useAccountApi();
  const { t } = useTA();
  const { c } = useDesign();
  const [labelKind, setLabelKind] = useState<LabelKind>(() => labelKindOf(initial.label));
  const [values, setValues] = useState<AddressFormValues>(() => {
    const kind = labelKindOf(initial.label);
    return kind === "other" ? initial : { ...initial, label: CANONICAL_LABEL[kind] };
  });
  const [errors, setErrors] = useState<AddressFormErrors>({});
  const [serverErrors, setServerErrors] = useState<Partial<Record<string, string>>>({});
  const [failure, setFailure] = useState<unknown>(null);
  const [failureText, setFailureText] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const hasInitialPin = initial.latitude.trim() !== "" && initial.longitude.trim() !== "";
  const pinSource = useRef<PinSource>(hasInitialPin ? "manual" : "none");
  const [lookup, setLookup] = useState<LookupStatus>("idle");
  const [pincodeResult, setPincodeResult] = useState<{ pin: string; status: Exclude<PincodeStatus, "idle" | "looking">; info: PincodeInfo | null } | null>(null);
  const pincodeSeq = useRef(0);
  const lookupSeq = useRef(0);
  const lastLookedUp = useRef("");
  const lookupOff = useRef(false);
  const [showCoords, setShowCoords] = useState(hasInitialPin);

  const set = <K extends AddressFormField>(field: K, value: AddressFormValues[K]) => {
    setValues((prev) => ({ ...prev, [field]: value }));
    setErrors((prev) => ({ ...prev, [field]: undefined }));
    setServerErrors((prev) => ({ ...prev, [field]: undefined }));
  };

  const pincode = values.pincode.trim();
  const pinComplete = PINCODE_PATTERN.test(pincode);
  const currentResult = pinComplete && pincodeResult?.pin === pincode ? pincodeResult : null;
  const pincodeInfo = currentResult?.info ?? null;
  const pincodeStatus: PincodeStatus = !pinComplete ? "idle" : (currentResult?.status ?? "looking");

  const errorFor = (field: AddressFormField): string | undefined => {
    const key: AddressErrorKey | undefined = errors[field];
    if (key) return t(`account.addresses.form.errors.${key}`, { state: pincodeInfo?.state ?? "" });
    return serverErrors[field];
  };

  // Look the PIN code up as soon as all six digits are in; anything older is ignored (seq).
  useEffect(() => {
    if (!PINCODE_PATTERN.test(pincode)) { pincodeSeq.current += 1; return; }
    const seq = ++pincodeSeq.current;
    api.addresses.lookupPincode(pincode).then(
      (info) => {
        if (seq !== pincodeSeq.current) return;
        setPincodeResult({ pin: pincode, status: "ok", info });
        setValues((prev) => ({
          ...prev,
          // The PIN tells us the state; only fill it in, never overwrite the user's choice.
          state: prev.state === "" && info.state ? info.state : prev.state,
          // A city that is not one of this PIN's places cannot stay selected (a saved one stays when editing).
          city: info.places.includes(prev.city) || prev.city === initial.city ? prev.city : "",
        }));
      },
      (error) => {
        if (seq !== pincodeSeq.current) return;
        setPincodeResult({ pin: pincode, status: isApiError(error) && error.code === "PINCODE_NOT_FOUND" ? "notFound" : "unavailable", info: null });
      },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pincode]);

  const places = pincodeInfo?.places ?? [];
  // A saved city that is no longer in the list stays visible so editing never silently loses it.
  const cityChoices = values.city !== "" && !places.includes(values.city) ? [values.city, ...places] : places;
  const stateMismatch = pincodeInfo?.state && values.state !== "" && pincodeInfo.state !== values.state ? pincodeInfo.state : null;
  const cityNeedsList = pincodeStatus === "ok" && places.length > 0;

  const canLookup = canGeocode(values);
  const addressKey = [values.line1, values.line2, values.landmark, values.city, values.state, values.pincode].map((v) => v.trim().toLowerCase()).join("|");

  async function lookupAddress(force: boolean) {
    if (!canLookup) return;
    if (!force && lastLookedUp.current === addressKey) return;
    lastLookedUp.current = addressKey;
    const seq = ++lookupSeq.current;
    setLookup("looking");
    const optional = (v: string) => (v.trim() === "" ? null : v.trim());
    try {
      const r = await api.addresses.geocode({
        line1: values.line1.trim(), line2: optional(values.line2), landmark: optional(values.landmark),
        city: values.city.trim(), state: values.state.trim(), pincode: values.pincode.trim(),
      });
      if (seq !== lookupSeq.current) return;
      if (!force && pinSource.current === "manual") { setLookup("idle"); return; }
      if (r.found && r.latitude !== null && r.longitude !== null) {
        pinSource.current = "auto";
        setValues((prev) => ({ ...prev, latitude: roundCoordinate(r.latitude as number), longitude: roundCoordinate(r.longitude as number) }));
        setErrors((prev) => ({ ...prev, latitude: undefined, longitude: undefined }));
        setLookup(r.approximate ? "approximate" : "found");
      } else setLookup("notFound");
    } catch (error) {
      if (seq !== lookupSeq.current) return;
      if (isApiError(error) && error.code === "GEOCODING_NOT_CONFIGURED") lookupOff.current = true;
      setLookup("unavailable");
    }
  }

  useEffect(() => {
    if (!canLookup || lookupOff.current || pinSource.current === "manual") return;
    const timer = setTimeout(() => void lookupAddress(false), LOOKUP_DEBOUNCE_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [addressKey, canLookup]);

  const hasPin = parseCoordinate(values.latitude) !== null && parseCoordinate(values.longitude) !== null;
  const clearPin = () => {
    pinSource.current = "none";
    lastLookedUp.current = "";
    setLookup("idle");
    setValues((prev) => ({ ...prev, latitude: "", longitude: "" }));
  };

  function pickLabelKind(kind: LabelKind) {
    setLabelKind(kind);
    // Home / Office save as a fixed word; Other starts blank (or keeps what was typed for Other).
    set("label", kind === "other" ? (labelKindOf(values.label) === "other" ? values.label : "") : CANONICAL_LABEL[kind]);
  }

  async function submit() {
    setFailure(null);
    setFailureText(null);
    const found = validateAddressForm(values, { pincodeState: pincodeInfo?.state ?? null, cityOptions: cityNeedsList ? places : undefined });
    setErrors(found);
    if (Object.keys(found).length > 0) { setFailureText(t("account.common.fixErrors")); return; }
    setSubmitting(true);
    try {
      await onSubmit(toAddressInput(values));
    } catch (error) {
      setFailure(error);
      if (isApiError(error) && error.code === "VALIDATION_ERROR") {
        const fields = fieldErrorsFromDetails(error.details);
        setServerErrors(Object.fromEntries(Object.entries(fields).filter(([k]) => (FORM_FIELDS as readonly string[]).includes(k))));
      }
    } finally {
      setSubmitting(false);
    }
  }

  const lookupMessage: Record<LookupStatus, string | null> = {
    idle: null, looking: t("account.addresses.map.locating"), found: t("ma.address.pinFound"), approximate: t("ma.address.pinApprox"),
    notFound: t("ma.address.pinNone"), unavailable: t("ma.address.pinOff"),
  };

  return (
    <Card style={{ gap: space.md }}>
      <Body small muted>{t("account.common.required")}</Body>

      <Body bold>{t("account.addresses.form.labelType")}</Body>
      <Row wrap>
        {(["home", "office", "other"] as const).map((kind) => (
          <Chip key={kind} selected={labelKind === kind} onPress={() => pickLabelKind(kind)}
            title={t(kind === "home" ? "account.addresses.form.labelHome" : kind === "office" ? "account.addresses.form.labelOffice" : "account.addresses.form.labelOther")} />
        ))}
      </Row>
      {labelKind === "other" ? (
        <View style={{ gap: space.xs }}>
          <Field label={t("account.addresses.form.labelOtherName")} value={values.label} maxLength={ADDRESS_LIMITS.label} onChangeText={(v) => set("label", v)} />
          {errorFor("label") ? <Body small style={{ color: c.error }}>{errorFor("label")}</Body> : <Body small muted>{t("account.addresses.form.labelOtherHint")}</Body>}
        </View>
      ) : null}

      <Field label={t("account.addresses.form.line1")} value={values.line1} onChangeText={(v) => set("line1", v)} autoComplete="street-address" maxLength={ADDRESS_LIMITS.line1} />
      <FieldError text={errorFor("line1")} />
      <Field label={t("account.addresses.form.line2")} value={values.line2} onChangeText={(v) => set("line2", v)} maxLength={ADDRESS_LIMITS.line2} />
      <FieldError text={errorFor("line2")} />
      <Field label={t("account.addresses.form.landmark")} value={values.landmark} onChangeText={(v) => set("landmark", v)} maxLength={ADDRESS_LIMITS.landmark} />
      <FieldError text={errorFor("landmark")} />

      <Field label={t("account.addresses.form.pincode")} value={values.pincode} onChangeText={(v) => set("pincode", v.replace(/\D/g, "").slice(0, 6))} keyboardType="number-pad" maxLength={6} autoComplete="postal-code" />
      <FieldError text={errorFor("pincode")} />
      {pincodeStatus === "looking" ? <Body small muted>{t("account.addresses.form.pincodeLooking")}</Body> : null}
      {pincodeStatus === "notFound" ? <Body small style={{ color: c.error }}>{t("account.addresses.form.pincodeNotFound")}</Body> : null}
      {pincodeStatus === "unavailable" ? <Body small muted>{t("account.addresses.form.pincodeUnavailable")}</Body> : null}

      <Picker
        label={t("account.addresses.form.state")}
        value={values.state as (typeof INDIA_STATES)[number] | ""}
        options={INDIA_STATES}
        placeholder={t("account.addresses.form.statePlaceholder")}
        onChange={(v) => set("state", v)}
        error={errorFor("state")}
      />
      {stateMismatch ? <Body small style={{ color: c.error }}>{t("account.addresses.form.errors.stateMismatch", { state: stateMismatch })}</Body> : null}

      {pincodeStatus === "ok" && cityChoices.length > 0 ? (
        <Picker label={t("account.addresses.form.city")} value={values.city} options={cityChoices} placeholder={t("account.addresses.form.cityPlaceholder")} onChange={(v) => set("city", v)} error={errorFor("city")} />
      ) : pincodeStatus === "unavailable" || pincodeStatus === "notFound" || pincodeStatus === "ok" ? (
        <>
          <Field label={t("account.addresses.form.city")} value={values.city} onChangeText={(v) => set("city", v)} maxLength={ADDRESS_LIMITS.city} />
          <FieldError text={errorFor("city")} />
        </>
      ) : (
        <>
          <Body small bold>{t("account.addresses.form.city")}</Body>
          <Body small muted>{t("account.addresses.form.cityNeedsPin")}</Body>
          <FieldError text={errorFor("city")} />
        </>
      )}

      <View style={{ gap: space.xs }}>
        {lookupMessage[lookup] ? <InfoPanel tone={lookup === "found" ? "info" : "warning"}><Body small>{lookupMessage[lookup]}</Body></InfoPanel> : null}
        {hasPin ? <Body small muted>{t("ma.address.pinned")}: {values.latitude}, {values.longitude}</Body> : null}
        <Row wrap>
          <Button variant="secondary" title={t("ma.address.findPin")} disabled={!canLookup || lookup === "looking"} onPress={() => { lookupOff.current = false; pinSource.current = pinSource.current === "manual" ? "manual" : "none"; void lookupAddress(true); }} />
          {hasPin ? <Button variant="secondary" title={t("ma.address.clearPin")} onPress={clearPin} /> : null}
        </Row>
        <Chip title={t("ma.address.coords")} selected={showCoords} onPress={() => setShowCoords((s) => !s)} />
        {showCoords ? (
          <View style={{ gap: space.sm }}>
            <Field label={t("account.addresses.map.latitude")} value={values.latitude} keyboardType="numbers-and-punctuation" onChangeText={(v) => { pinSource.current = "manual"; set("latitude", v); }} />
            <FieldError text={errorFor("latitude")} />
            <Field label={t("account.addresses.map.longitude")} value={values.longitude} keyboardType="numbers-and-punctuation" onChangeText={(v) => { pinSource.current = "manual"; set("longitude", v); }} />
            <FieldError text={errorFor("longitude")} />
            <Body small muted>{t("account.addresses.map.coordsHint")}</Body>
          </View>
        ) : null}
      </View>

      <Chip title={t("account.addresses.form.isDefault")} selected={values.isDefault} onPress={() => set("isDefault", !values.isDefault)} />

      {failureText ? <Body small style={{ color: c.error }}>{failureText}</Body> : null}
      {failure ? <ErrorState message={errorMessage(t, failure)} /> : null}
      <Button title={t(mode === "add" ? "account.addresses.form.submitAdd" : "account.addresses.form.submitEdit")} busy={submitting} onPress={() => void submit()} />
      <Button variant="secondary" title={t("account.common.cancel")} disabled={submitting} onPress={onCancel} />
    </Card>
  );
}

function FieldError({ text }: { text?: string }) {
  const { c } = useDesign();
  return text ? <Body small style={{ color: c.error }}>{text}</Body> : null;
}
