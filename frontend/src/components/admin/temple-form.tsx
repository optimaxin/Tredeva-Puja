"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { ErrorNotice, useIdentityErrorMessage } from "@/components/account/feedback";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { INDIA_STATES } from "@/lib/india-states";
import { bpsToPercentText, percentTextToBps } from "@/lib/admin/config-form";
import { parseSlugList, slugify } from "@/lib/temples/admin-form";
import type { AdminTempleDetail, TempleFields } from "@/lib/temples/types";

export type TempleFormValues = TempleFields;

/** Create (with a slug) or edit one temple's profile. Commission is a percent here, basis points on the wire. */
export function TempleForm({
  initial,
  onSubmit,
  submitLabel,
}: {
  /** Set to edit; omit to create (then the slug is asked for). */
  initial?: AdminTempleDetail;
  onSubmit: (values: TempleFormValues) => Promise<void>;
  submitLabel: string;
}) {
  const t = useTranslations("adminTemples.form");
  const describe = useIdentityErrorMessage();
  const editing = initial !== undefined;
  const [name, setName] = useState(initial?.name ?? "");
  const [nameHi, setNameHi] = useState(initial?.nameHi ?? "");
  const [slug, setSlug] = useState(initial?.slug ?? "");
  const [slugTouched, setSlugTouched] = useState(false);
  const [legalName, setLegalName] = useState(initial?.legalName ?? "");
  const [city, setCity] = useState(initial?.city ?? "");
  const [state, setState] = useState(initial?.state ?? "");
  const [registrationNo, setRegistrationNo] = useState(initial?.registrationNo ?? "");
  const [deities, setDeities] = useState((initial?.deitySlugs ?? []).join(", "));
  const [description, setDescription] = useState(initial?.description ?? "");
  const [descriptionHi, setDescriptionHi] = useState(initial?.descriptionHi ?? "");
  const [commission, setCommission] = useState(
    bpsToPercentText(initial?.commissionBps ?? 0),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const commissionBps = percentTextToBps(commission);
  const valid =
    name.trim() !== "" &&
    legalName.trim() !== "" &&
    city.trim() !== "" &&
    state !== "" &&
    /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) &&
    commissionBps !== null &&
    commissionBps <= 10000;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!valid || commissionBps === null) return;
    setBusy(true);
    setError(null);
    try {
      await onSubmit({
        slug,
        name: name.trim(),
        nameHi: nameHi.trim() || null,
        legalName: legalName.trim(),
        registrationNo: registrationNo.trim() || null,
        city: city.trim(),
        state,
        deitySlugs: parseSlugList(deities),
        description: description.trim() || null,
        descriptionHi: descriptionHi.trim() || null,
        commissionBps,
      });
    } catch (err) {
      setError(describe(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="grid gap-4 md:grid-cols-2" noValidate>
      <Field label={t("name")} required>
        {(p) => (
          <Input
            {...p}
            value={name}
            maxLength={120}
            onChange={(e) => {
              setName(e.target.value);
              if (!editing && !slugTouched) setSlug(slugify(e.target.value));
            }}
          />
        )}
      </Field>
      <Field label={t("nameHi")}>
        {(p) => (
          <Input
            {...p}
            lang="hi"
            value={nameHi}
            maxLength={120}
            onChange={(e) => setNameHi(e.target.value)}
          />
        )}
      </Field>
      <Field label={t("slug")} hint={editing ? t("slugLocked") : t("slugHint")} required>
        {(p) => (
          <Input
            {...p}
            value={slug}
            disabled={editing}
            maxLength={80}
            onChange={(e) => {
              setSlugTouched(true);
              setSlug(e.target.value.toLowerCase());
            }}
          />
        )}
      </Field>
      <Field label={t("legalName")} hint={t("legalNameHint")} required>
        {(p) => (
          <Input
            {...p}
            value={legalName}
            maxLength={160}
            onChange={(e) => setLegalName(e.target.value)}
          />
        )}
      </Field>
      <Field label={t("city")} required>
        {(p) => (
          <Input
            {...p}
            value={city}
            maxLength={80}
            onChange={(e) => setCity(e.target.value)}
          />
        )}
      </Field>
      <Field label={t("state")} required>
        {(p) => (
          <Select {...p} value={state} onChange={(e) => setState(e.target.value)}>
            <option value="">{t("chooseState")}</option>
            {INDIA_STATES.map((x) => (
              <option key={x} value={x}>
                {x}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <Field label={t("registrationNo")} hint={t("registrationNoHint")}>
        {(p) => (
          <Input
            {...p}
            value={registrationNo}
            maxLength={80}
            onChange={(e) => setRegistrationNo(e.target.value)}
          />
        )}
      </Field>
      <Field label={t("deities")} hint={t("deitiesHint")} className="md:col-span-2">
        {(p) => (
          <Input {...p} value={deities} onChange={(e) => setDeities(e.target.value)} />
        )}
      </Field>
      <Field label={t("description")} className="md:col-span-2">
        {(p) => (
          <Textarea
            {...p}
            value={description}
            maxLength={4000}
            onChange={(e) => setDescription(e.target.value)}
          />
        )}
      </Field>
      <Field label={t("descriptionHi")} className="md:col-span-2">
        {(p) => (
          <Textarea
            {...p}
            lang="hi"
            value={descriptionHi}
            maxLength={4000}
            onChange={(e) => setDescriptionHi(e.target.value)}
          />
        )}
      </Field>
      <Field
        label={t("commission")}
        hint={t("commissionHint")}
        error={
          commissionBps === null || commissionBps > 10000
            ? t("commissionInvalid")
            : undefined
        }
      >
        {(p) => (
          <Input
            {...p}
            inputMode="decimal"
            value={commission}
            onChange={(e) => setCommission(e.target.value)}
          />
        )}
      </Field>
      <div className="flex flex-col gap-3 md:col-span-2">
        {error ? <ErrorNotice>{error}</ErrorNotice> : null}
        <Button
          type="submit"
          variant="primary-light"
          className="self-start"
          loading={busy}
          loadingLabel={t("saving")}
          disabled={!valid}
        >
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}
