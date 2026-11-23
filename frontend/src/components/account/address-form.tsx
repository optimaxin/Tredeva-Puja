"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input, Select } from "@/components/ui/field";
import {
  fieldErrorsFromDetails,
  isIdentityApiError,
  PINCODE_PATTERN,
  type AddressInput,
  type GeocodeInput,
  type GeocodeResult,
  type PincodeInfo,
} from "@/lib/api/identity";
import { INDIA_STATES } from "@/lib/india-states";
import { getMapStyle } from "@/lib/maps";
import {
  parseCoordinate,
  roundCoordinate,
  toAddressInput,
  validateAddressForm,
  type AddressFormErrors,
  type AddressFormField,
  type AddressFormValues,
} from "@/lib/validation/address";
import { LazyAddressMap } from "./address-map-lazy";
import { ErrorNotice, useIdentityErrorMessage } from "./feedback";

export interface AddressFormProps {
  mode: "add" | "edit";
  initial: AddressFormValues;
  /** Saves the address. Reject (with the thrown API error) to keep the form open. */
  onSubmit: (input: AddressInput) => Promise<void>;
  onCancel: () => void;
  /** Finds the address on the map. Without it the pin is placed by hand only. */
  onGeocode?: (input: GeocodeInput) => Promise<GeocodeResult>;
  /** Loads the state and places of a PIN code: the options of the City / Village dropdown. */
  onLookupPincode?: (pincode: string) => Promise<PincodeInfo>;
}

/** Where the current pin came from: an address lookup may replace "auto", never "manual". */
type PinSource = "none" | "auto" | "manual";
type PincodeStatus = "idle" | "looking" | "ok" | "notFound" | "unavailable";
type LookupStatus =
  "idle" | "looking" | "found" | "approximate" | "notFound" | "unavailable";
/** Wait for the user to stop typing before spending a lookup. */
const LOOKUP_DEBOUNCE_MS = 900;
const ZOOM_FOR = { address: 17, street: 16, area: 14 } as const;

const FORM_FIELDS: readonly AddressFormField[] = [
  "label",
  "line1",
  "line2",
  "landmark",
  "city",
  "state",
  "pincode",
  "latitude",
  "longitude",
  "isDefault",
];

type LabelKind = "home" | "office" | "other";
const CANONICAL_LABEL: Record<Exclude<LabelKind, "other">, string> = {
  home: "Home",
  office: "Office",
};

/** Which radio an existing label corresponds to. A blank label (new address) starts as Home. */
function labelKindOf(label: string): LabelKind {
  const l = label.trim().toLowerCase();
  if (l === "" || l === "home") return "home";
  if (l === "office") return "office";
  return "other";
}

/** Add / edit address. The map pin is optional; coordinates can always be typed. */
export function AddressForm({
  mode,
  initial,
  onSubmit,
  onCancel,
  onGeocode,
  onLookupPincode,
}: AddressFormProps) {
  const t = useTranslations("account");
  const describe = useIdentityErrorMessage();
  const [labelKind, setLabelKind] = useState<LabelKind>(() => labelKindOf(initial.label));
  const [values, setValues] = useState<AddressFormValues>(() => {
    const kind = labelKindOf(initial.label);
    return kind === "other" ? initial : { ...initial, label: CANONICAL_LABEL[kind] };
  });
  const customLabelRef = useRef<HTMLInputElement>(null);
  const pickLabelKind = (kind: LabelKind) => {
    setLabelKind(kind);
    // Home / Office save as a fixed word; Other starts blank (or keeps what was typed for Other).
    set(
      "label",
      kind === "other"
        ? labelKindOf(values.label) === "other"
          ? values.label
          : ""
        : CANONICAL_LABEL[kind],
    );
    if (kind === "other") requestAnimationFrame(() => customLabelRef.current?.focus());
  };
  const [errors, setErrors] = useState<AddressFormErrors>({});
  const [serverErrors, setServerErrors] = useState<Partial<Record<string, string>>>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [mapFailed, setMapFailed] = useState(false);
  const [pinNote, setPinNote] = useState("");
  const hasInitialPin = initial.latitude.trim() !== "" && initial.longitude.trim() !== "";
  const pinSourceRef = useRef<PinSource>(hasInitialPin ? "manual" : "none");
  const [lookup, setLookup] = useState<LookupStatus>("idle");
  const [focus, setFocus] = useState<{
    latitude: number;
    longitude: number;
    zoom: number;
    id: number;
  } | null>(null);
  /** Result of the latest PIN lookup, tagged with the PIN it belongs to so a stale one is never used. */
  const [pincodeResult, setPincodeResult] = useState<{
    pin: string;
    status: Exclude<PincodeStatus, "idle" | "looking">;
    info: PincodeInfo | null;
  } | null>(null);
  const pincodeSeq = useRef(0);
  const savedPincode = useRef(initial.pincode.trim());
  const lookupSeq = useRef(0);
  const lastLookedUp = useRef("");
  const lookupOff = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  // Move focus into the form when it opens so keyboard and screen reader users land in it.
  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  const set = <K extends AddressFormField>(field: K, value: AddressFormValues[K]) => {
    setValues((prev) => ({ ...prev, [field]: value }));
    setErrors((prev) => ({ ...prev, [field]: undefined }));
    setServerErrors((prev) => ({ ...prev, [field]: undefined }));
  };

  const errorFor = (field: AddressFormField): string | undefined => {
    const key = errors[field];
    if (key)
      return t(`addresses.form.errors.${key}`, { state: pincodeInfo?.state ?? "" });
    return serverErrors[field];
  };

  const focusFirstInvalid = () =>
    requestAnimationFrame(() =>
      formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(),
    );

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFailure(null);
    const found = validateAddressForm(values, {
      pincodeState: pincodeInfo?.state ?? null,
      cityOptions: pincodeInfo ? pincodeInfo.places : undefined,
    });
    setErrors(found);
    if (Object.keys(found).length > 0) {
      setFailure(t("common.fixErrors"));
      focusFirstInvalid();
      return;
    }
    setSubmitting(true);
    try {
      await onSubmit(toAddressInput(values));
    } catch (error) {
      setFailure(describe(error));
      if (isIdentityApiError(error) && error.code === "VALIDATION_ERROR") {
        const fields = fieldErrorsFromDetails(error.details);
        const mine = Object.fromEntries(
          Object.entries(fields).filter(([key]) =>
            (FORM_FIELDS as readonly string[]).includes(key),
          ),
        );
        setServerErrors(mine);
        if (Object.keys(mine).length > 0) focusFirstInvalid();
      }
    } finally {
      setSubmitting(false);
    }
  }

  const pincode = values.pincode.trim();
  const pinComplete = PINCODE_PATTERN.test(pincode);
  const currentResult =
    pinComplete && pincodeResult?.pin === pincode ? pincodeResult : null;
  const pincodeInfo = currentResult?.info ?? null;
  const pincodeStatus: PincodeStatus =
    !onLookupPincode || !pinComplete ? "idle" : (currentResult?.status ?? "looking");

  /** Loads the places of the PIN code into the City / Village dropdown. */
  async function loadPincode(pin: string) {
    if (!onLookupPincode) return;
    const seq = ++pincodeSeq.current;
    try {
      const info = await onLookupPincode(pin);
      if (seq !== pincodeSeq.current) return; // the PIN changed while we were asking
      setPincodeResult({ pin, status: "ok", info });
      setValues((prev) => ({
        ...prev,
        // The PIN tells us the state; only fill it in, never overwrite the user's choice.
        state: prev.state === "" && info.state ? info.state : prev.state,
        // A city that is not one of this PIN's places cannot stay selected.
        city:
          info.places.includes(prev.city) || prev.city === initial.city ? prev.city : "",
      }));
    } catch (error) {
      if (seq !== pincodeSeq.current) return;
      setPincodeResult({
        pin,
        status:
          isIdentityApiError(error) && error.code === "PINCODE_NOT_FOUND"
            ? "notFound"
            : "unavailable",
        info: null,
      });
    }
  }

  // Look the PIN code up as soon as all six digits are in. Anything older is ignored (see seq).
  useEffect(() => {
    if (!onLookupPincode) return;
    if (!PINCODE_PATTERN.test(pincode)) {
      pincodeSeq.current += 1;
      return;
    }
    const timer = setTimeout(() => void loadPincode(pincode), 0);
    return () => clearTimeout(timer);
    // loadPincode reads the latest props; only the PIN itself should re-run the lookup.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pincode]);

  const places = pincodeInfo?.places ?? [];
  // A saved city that is no longer in the list stays visible so editing never silently loses it.
  const cityChoices =
    values.city !== "" && !places.includes(values.city)
      ? [values.city, ...places]
      : places;
  const stateMismatch =
    pincodeInfo?.state && values.state !== "" && pincodeInfo.state !== values.state
      ? pincodeInfo.state
      : null;

  const markPin = (source: PinSource) => {
    pinSourceRef.current = source;
  };

  const canLookup =
    Boolean(onGeocode) &&
    values.line1.trim().length >= 3 &&
    values.city.trim() !== "" &&
    values.state.trim() !== "" &&
    PINCODE_PATTERN.test(values.pincode.trim());
  const addressKey = [
    values.line1,
    values.line2,
    values.landmark,
    values.city,
    values.state,
    values.pincode,
  ]
    .map((v) => v.trim().toLowerCase())
    .join("|");

  /** Looks the address up and, unless the user placed the pin themselves, moves the pin there. */
  async function lookupAddress(force: boolean) {
    if (!onGeocode || !canLookup) return;
    if (!force && lastLookedUp.current === addressKey) return;
    lastLookedUp.current = addressKey;
    const seq = ++lookupSeq.current;
    setLookup("looking");
    const optional = (v: string) => (v.trim() === "" ? null : v.trim());
    try {
      const result = await onGeocode({
        line1: values.line1.trim(),
        line2: optional(values.line2),
        landmark: optional(values.landmark),
        city: values.city.trim(),
        state: values.state.trim(),
        pincode: values.pincode.trim(),
      });
      if (seq !== lookupSeq.current) return; // a newer lookup is running
      if (!force && pinSourceRef.current === "manual") {
        setLookup("idle"); // the user placed a pin while we were looking: theirs wins
        return;
      }
      if (result.found && result.latitude !== null && result.longitude !== null) {
        markPin("auto");
        setValues((prev) => ({
          ...prev,
          latitude: roundCoordinate(result.latitude as number),
          longitude: roundCoordinate(result.longitude as number),
        }));
        setErrors((prev) => ({ ...prev, latitude: undefined, longitude: undefined }));
        setFocus((prev) => ({
          latitude: result.latitude as number,
          longitude: result.longitude as number,
          zoom: ZOOM_FOR[result.precision ?? "area"],
          id: (prev?.id ?? 0) + 1,
        }));
        setLookup(result.approximate ? "approximate" : "found");
      } else {
        setLookup("notFound");
      }
    } catch (error) {
      if (seq !== lookupSeq.current) return;
      if (isIdentityApiError(error) && error.code === "GEOCODING_NOT_CONFIGURED") {
        lookupOff.current = true; // no point asking again
      }
      setLookup("unavailable");
    }
  }

  // Find the address on the map a moment after the user stops typing.
  useEffect(() => {
    if (!canLookup || lookupOff.current || pinSourceRef.current === "manual") return;
    const timer = setTimeout(() => void lookupAddress(false), LOOKUP_DEBOUNCE_MS);
    return () => clearTimeout(timer);
    // lookupAddress reads the latest values; the address key is what should re-arm the timer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [addressKey, canLookup]);

  const latitude = parseCoordinate(values.latitude);
  const longitude = parseCoordinate(values.longitude);
  const validPin =
    latitude !== null &&
    longitude !== null &&
    Math.abs(latitude) <= 90 &&
    Math.abs(longitude) <= 180;
  const hasCoordinates = values.latitude.trim() !== "" || values.longitude.trim() !== "";

  const onPick = (lat: number, lng: number) => {
    const la = roundCoordinate(lat);
    const lo = roundCoordinate(lng);
    markPin("manual");
    setValues((prev) => ({ ...prev, latitude: la, longitude: lo }));
    setErrors((prev) => ({ ...prev, latitude: undefined, longitude: undefined }));
    setPinNote(t("addresses.map.pinSet", { lat: la, lng: lo }));
  };

  const clearPin = () => {
    markPin("none");
    lastLookedUp.current = "";
    setLookup("idle");
    setValues((prev) => ({ ...prev, latitude: "", longitude: "" }));
    setErrors((prev) => ({ ...prev, latitude: undefined, longitude: undefined }));
    setPinNote(t("addresses.map.pinCleared"));
  };

  const mapPlaceholder = (
    <div
      aria-busy="true"
      className="flex h-64 items-center justify-center rounded-lg border border-ctx-line bg-cream sm:h-80"
    >
      <p className="type-body-sm text-ctx-muted">{t("addresses.map.loading")}</p>
    </div>
  );

  const idPrefix = mode === "add" ? "address-add" : "address-edit";

  return (
    <Card
      as="section"
      aria-labelledby={`${idPrefix}-title`}
      className="flex flex-col gap-6"
    >
      <h2
        id={`${idPrefix}-title`}
        ref={headingRef}
        tabIndex={-1}
        className="type-h3 text-ctx-heading outline-none"
      >
        {t(mode === "add" ? "addresses.form.addTitle" : "addresses.form.editTitle")}
      </h2>

      <form
        ref={formRef}
        onSubmit={handleSubmit}
        noValidate
        className="flex flex-col gap-6"
      >
        <p className="type-body-sm text-ctx-muted">{t("common.required")}</p>

        <fieldset className="flex flex-col gap-3">
          <legend className="type-label text-ctx-heading">
            {t("addresses.form.labelType")}
          </legend>
          <div className="flex flex-wrap gap-3">
            {(["home", "office", "other"] as const).map((kind) => (
              <label
                key={kind}
                className={cn(
                  "flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-ctx-line px-4 type-body text-ctx-heading",
                  "has-[:checked]:border-indigo has-[:checked]:bg-indigo/5",
                )}
              >
                <input
                  type="radio"
                  name="labelKind"
                  value={kind}
                  checked={labelKind === kind}
                  onChange={() => pickLabelKind(kind)}
                  className="size-5 shrink-0 accent-indigo"
                />
                {t(
                  kind === "home"
                    ? "addresses.form.labelHome"
                    : kind === "office"
                      ? "addresses.form.labelOffice"
                      : "addresses.form.labelOther",
                )}
              </label>
            ))}
          </div>
        </fieldset>

        {labelKind === "other" ? (
          <Field
            label={t("addresses.form.labelOtherName")}
            hint={t("addresses.form.labelOtherHint")}
            error={errorFor("label")}
            required
          >
            {(p) => (
              <Input
                {...p}
                ref={customLabelRef}
                name="label"
                value={values.label}
                onChange={(e) => set("label", e.target.value)}
              />
            )}
          </Field>
        ) : null}

        <Field
          label={t("addresses.form.pincode")}
          hint={t("addresses.form.pincodeHint")}
          error={errorFor("pincode")}
          required
          className="sm:max-w-xs"
        >
          {(p) => (
            <Input
              {...p}
              name="pincode"
              inputMode="numeric"
              autoComplete="postal-code"
              maxLength={6}
              value={values.pincode}
              onChange={(e) => {
                const digits = e.target.value.replace(/\D/g, "");
                setValues((prev) => ({
                  ...prev,
                  pincode: digits,
                  // A different PIN means different places: the old city no longer applies.
                  city: digits === savedPincode.current ? prev.city : "",
                }));
                setErrors((prev) => ({ ...prev, pincode: undefined, city: undefined }));
                setServerErrors((prev) => ({ ...prev, pincode: undefined }));
              }}
            />
          )}
        </Field>

        {pincodeStatus === "looking" ? (
          <p role="status" aria-live="polite" className="type-body-sm text-ctx-muted">
            {t("addresses.form.pincodeLooking")}
          </p>
        ) : null}
        {pincodeStatus === "notFound" ? (
          <p role="alert" className="type-body-sm text-error-ink">
            {t("addresses.form.pincodeNotFound")}
          </p>
        ) : null}
        {pincodeStatus === "unavailable" ? (
          <div
            role="alert"
            className="flex flex-wrap items-center gap-3 type-body-sm text-error-ink"
          >
            <span>{t("addresses.form.pincodeUnavailable")}</span>
            <Button
              type="button"
              variant="secondary-light"
              size="sm"
              onClick={() => {
                setPincodeResult(null); // shows "looking" again while we retry
                void loadPincode(pincode);
              }}
            >
              {t("addresses.form.pincodeRetry")}
            </Button>
          </div>
        ) : null}

        <div className="grid gap-6 sm:grid-cols-2">
          <Field
            label={t("addresses.form.state")}
            error={
              errorFor("state") ??
              (stateMismatch
                ? t("addresses.form.errors.stateMismatch", { state: stateMismatch })
                : undefined)
            }
            required
          >
            {(p) => (
              <Select
                {...p}
                name="state"
                autoComplete="address-level1"
                value={values.state}
                onChange={(e) => set("state", e.target.value)}
              >
                <option value="">{t("addresses.form.statePlaceholder")}</option>
                {INDIA_STATES.map((state) => (
                  <option key={state} value={state}>
                    {state}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field
            label={t("addresses.form.city")}
            hint={t("addresses.form.cityHint")}
            error={errorFor("city")}
            required
          >
            {(p) => (
              <Select
                {...p}
                name="city"
                autoComplete="address-level2"
                value={values.city}
                disabled={cityChoices.length === 0}
                onChange={(e) => set("city", e.target.value)}
              >
                <option value="">
                  {t(
                    cityChoices.length === 0 && pincodeStatus !== "looking"
                      ? "addresses.form.cityNeedsPin"
                      : "addresses.form.cityPlaceholder",
                  )}
                </option>
                {cityChoices.map((place) => (
                  <option key={place} value={place}>
                    {place}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </div>

        <Field
          label={t("addresses.form.line1")}
          hint={t("addresses.form.line1Hint")}
          error={errorFor("line1")}
          required
        >
          {(p) => (
            <Input
              {...p}
              name="line1"
              autoComplete="address-line1"
              value={values.line1}
              onChange={(e) => set("line1", e.target.value)}
            />
          )}
        </Field>

        <Field label={t("addresses.form.line2")} error={errorFor("line2")}>
          {(p) => (
            <Input
              {...p}
              name="line2"
              autoComplete="address-line2"
              value={values.line2}
              onChange={(e) => set("line2", e.target.value)}
            />
          )}
        </Field>

        <Field label={t("addresses.form.landmark")} error={errorFor("landmark")}>
          {(p) => (
            <Input
              {...p}
              name="landmark"
              value={values.landmark}
              onChange={(e) => set("landmark", e.target.value)}
            />
          )}
        </Field>

        <fieldset className="flex flex-col gap-4">
          <legend className="type-h3 text-ctx-heading">
            {t("addresses.map.heading")}
          </legend>
          <p className="type-body-sm text-ctx-muted">{t("addresses.map.hint")}</p>

          {mapFailed ? (
            <p
              role="status"
              className="rounded-lg bg-warning/10 p-4 type-body-sm text-warning-ink"
            >
              {t("addresses.map.failed")}
            </p>
          ) : (
            <>
              <LazyAddressMap
                latitude={validPin ? latitude : null}
                longitude={validPin ? longitude : null}
                onPick={onPick}
                onError={() => setMapFailed(true)}
                label={t("addresses.map.label")}
                focus={focus}
                fallback={mapPlaceholder}
              />
              <p className="type-body-sm text-ctx-muted">
                {t(
                  getMapStyle().provider === "aws"
                    ? "addresses.map.attributionAws"
                    : "addresses.map.attribution",
                )}
              </p>
            </>
          )}

          {onGeocode ? (
            <div className="flex flex-col gap-3">
              <p role="status" aria-live="polite" className="type-body-sm text-ctx-muted">
                {lookup === "looking"
                  ? t("addresses.map.locating")
                  : lookup === "found"
                    ? t("addresses.map.found")
                    : lookup === "approximate"
                      ? t("addresses.map.foundApprox")
                      : lookup === "notFound"
                        ? t("addresses.map.notFound")
                        : lookup === "unavailable"
                          ? t("addresses.map.lookupUnavailable")
                          : !canLookup && !hasCoordinates
                            ? t("addresses.map.needMore")
                            : ""}
              </p>
              <div>
                <Button
                  type="button"
                  variant="secondary-light"
                  size="sm"
                  disabled={!canLookup || lookup === "looking"}
                  onClick={() => void lookupAddress(true)}
                >
                  {t("addresses.map.locate")}
                </Button>
              </div>
            </div>
          ) : null}

          <div className="grid gap-6 sm:grid-cols-2">
            <Field label={t("addresses.map.latitude")} error={errorFor("latitude")}>
              {(p) => (
                <Input
                  {...p}
                  name="latitude"
                  inputMode="decimal"
                  value={values.latitude}
                  onChange={(e) => {
                    markPin("manual");
                    set("latitude", e.target.value);
                  }}
                />
              )}
            </Field>
            <Field label={t("addresses.map.longitude")} error={errorFor("longitude")}>
              {(p) => (
                <Input
                  {...p}
                  name="longitude"
                  inputMode="decimal"
                  value={values.longitude}
                  onChange={(e) => {
                    markPin("manual");
                    set("longitude", e.target.value);
                  }}
                />
              )}
            </Field>
          </div>
          <p className="type-body-sm text-ctx-muted">{t("addresses.map.coordsHint")}</p>
          {hasCoordinates ? (
            <div>
              <Button
                type="button"
                variant="secondary-light"
                size="sm"
                onClick={clearPin}
              >
                {t("addresses.map.clear")}
              </Button>
            </div>
          ) : null}
          <p role="status" aria-live="polite" className="sr-only">
            {pinNote}
          </p>
        </fieldset>

        <label className="flex min-h-11 cursor-pointer items-center gap-3 type-body text-ctx-heading">
          <input
            type="checkbox"
            name="isDefault"
            checked={values.isDefault}
            disabled={mode === "edit" && initial.isDefault}
            onChange={(e) => set("isDefault", e.target.checked)}
            className="size-6 shrink-0 accent-indigo"
          />
          {t("addresses.form.isDefault")}
        </label>

        {failure ? <ErrorNotice>{failure}</ErrorNotice> : null}

        <div className="flex flex-wrap gap-3">
          <Button
            type="submit"
            variant="primary-light"
            loading={submitting}
            loadingLabel={t("common.saving")}
          >
            {t(mode === "add" ? "addresses.form.submitAdd" : "addresses.form.submitEdit")}
          </Button>
          <Button type="button" variant="secondary-light" onClick={onCancel}>
            {t("common.cancel")}
          </Button>
        </div>
      </form>
    </Card>
  );
}
