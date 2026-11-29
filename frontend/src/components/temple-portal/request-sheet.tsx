"use client";

import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState, type FormEvent } from "react";
import { ErrorNotice, useIdentityErrorMessage } from "@/components/account/feedback";
import { useApiAction } from "@/components/pandit/use-api-action";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { catalogLookupApi, type CatalogLookupApi } from "@/lib/api/catalog-lookup";
import type { PujaSummary } from "@/lib/catalog/types";
import {
  buildOfferingChangeAmount,
  buildOfferingCreate,
  buildProfileChange,
  buildPujaChangePrice,
  buildPujaCreate,
  buildSlotCancel,
  reasonProblem,
  toCreateInput,
  REASON_MAX,
  type AmountDraft,
} from "@/lib/temple-portal/requests";
import type { RequestKind, PortalRequest } from "@/lib/temple-portal/types";
import { VIEWING_MODES, type ViewingMode } from "@/lib/temples/types";
import { ApprovalNote } from "./common";
import { useTemplePortal } from "./portal-context";

export interface RequestTarget {
  id: string;
  /** What the person sees ("Rudrabhishek", "Mon 1 Dec, 6:30 am"). */
  label: string;
  /** Rupees as text, to prefill a price or amount (e.g. "1500"). */
  currentPrice?: string;
  currentAmount?: AmountDraft;
}

const emptyAmount: AmountDraft = { mode: "fixed", amount: "", min: "", max: "" };

/**
 * The form for a decision that needs administrator approval. One sheet for all six kinds: the
 * kind picks the fields; the payload comes from lib/temple-portal/requests.ts (pure, tested).
 * The "this needs approval" explanation is always visible: nothing here changes anything until
 * an administrator approves.
 */
export function RequestSheet({
  open,
  onOpenChange,
  kind,
  target,
  onFiled,
  catalog = catalogLookupApi,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  kind: RequestKind;
  target?: RequestTarget;
  onFiled?: (request: PortalRequest) => void;
  catalog?: Pick<CatalogLookupApi, "pujas">;
}) {
  const t = useTranslations("templePortal.requestForm");
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="overflow-y-auto sm:max-w-lg" closeLabel={t("close")}>
        {/* The body mounts only while open, so every opening starts with an empty form. */}
        {open ? (
          <Body
            kind={kind}
            target={target}
            catalog={catalog}
            onDone={(r) => {
              onFiled?.(r);
              onOpenChange(false);
            }}
            onCancel={() => onOpenChange(false)}
          />
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

function Body({
  kind,
  target,
  catalog,
  onDone,
  onCancel,
}: {
  kind: RequestKind;
  target?: RequestTarget;
  catalog: Pick<CatalogLookupApi, "pujas">;
  onDone: (r: PortalRequest) => void;
  onCancel: () => void;
}) {
  const t = useTranslations("templePortal.requestForm");
  const kinds = useTranslations("templePortal.requestKind");
  const { api } = useTemplePortal();
  const { busy, error, run } = useApiAction();
  const [shown, setShown] = useState(false);

  const [reason, setReason] = useState("");
  // offering fields
  const [name, setName] = useState("");
  const [nameHi, setNameHi] = useState("");
  const [description, setDescription] = useState("");
  const [descriptionHi, setDescriptionHi] = useState("");
  const [amount, setAmount] = useState<AmountDraft>(target?.currentAmount ?? emptyAmount);
  // puja fields
  const [pujaTypeId, setPujaTypeId] = useState("");
  const [price, setPrice] = useState(target?.currentPrice ?? "");
  const [capacity, setCapacity] = useState("");
  const [modes, setModes] = useState<ViewingMode[]>([]);

  const built = (() => {
    switch (kind) {
      case "offering_create":
        return buildOfferingCreate({
          ...amount,
          name,
          nameHi,
          description,
          descriptionHi,
        });
      case "offering_change_amount":
        return buildOfferingChangeAmount(amount);
      case "puja_create":
        return buildPujaCreate({
          pujaTypeId,
          price,
          capacity,
          modes,
          description,
          descriptionHi,
        });
      case "puja_change_price":
        return buildPujaChangePrice(price);
      case "slot_cancel":
        return buildSlotCancel();
      case "profile_change":
        return buildProfileChange({ description, descriptionHi });
    }
  })();
  const problem = shown && !built.ok ? built.problem : null;
  const reasonIssue = shown ? reasonProblem(reason) : null;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setShown(true);
    if (!built.ok || reasonProblem(reason)) return;
    const r = await run(() =>
      api.requests.create(toCreateInput(kind, built.payload, reason, target?.id)),
    );
    if (r.ok) onDone(r.value);
  }

  const err = (key: string) =>
    problem === key ? t(`problem.${key}` as never) : undefined;

  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-5 p-4">
      <SheetHeader className="p-0 pr-10">
        <SheetTitle>{kinds(kind)}</SheetTitle>
        <SheetDescription>
          {target ? t("forTarget", { target: target.label }) : t(`lead.${kind}`)}
        </SheetDescription>
      </SheetHeader>
      <ApprovalNote />

      {kind === "offering_create" ? (
        <>
          <Field label={t("name")} required error={err("name") ?? err("slug")}>
            {(f) => (
              <Input
                {...f}
                maxLength={120}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            )}
          </Field>
          <Field label={t("nameHi")}>
            {(f) => (
              <Input
                {...f}
                maxLength={120}
                lang="hi"
                value={nameHi}
                onChange={(e) => setNameHi(e.target.value)}
              />
            )}
          </Field>
          <AmountFields
            value={amount}
            onChange={setAmount}
            error={err("amount") ?? err("range")}
          />
          <Field label={t("description")}>
            {(f) => (
              <Textarea
                {...f}
                maxLength={1000}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            )}
          </Field>
          <Field label={t("descriptionHi")}>
            {(f) => (
              <Textarea
                {...f}
                maxLength={1000}
                lang="hi"
                value={descriptionHi}
                onChange={(e) => setDescriptionHi(e.target.value)}
              />
            )}
          </Field>
        </>
      ) : null}

      {kind === "offering_change_amount" ? (
        <AmountFields
          value={amount}
          onChange={setAmount}
          error={err("amount") ?? err("range")}
        />
      ) : null}

      {kind === "puja_create" ? (
        <>
          <PujaTypePicker
            catalog={catalog}
            value={pujaTypeId}
            onChange={setPujaTypeId}
            error={err("puja")}
          />
          <Field label={t("price")} required error={err("price")} hint={t("priceHint")}>
            {(f) => (
              <Input
                {...f}
                inputMode="decimal"
                value={price}
                onChange={(e) => setPrice(e.target.value)}
              />
            )}
          </Field>
          <Field
            label={t("capacity")}
            required
            error={err("capacity")}
            hint={t("capacityHint")}
          >
            {(f) => (
              <Input
                {...f}
                inputMode="numeric"
                value={capacity}
                onChange={(e) => setCapacity(e.target.value)}
              />
            )}
          </Field>
          <fieldset className="flex flex-col gap-1">
            <legend className="mb-2 type-label text-ctx-heading">{t("modes")}</legend>
            {VIEWING_MODES.map((m) => (
              <label key={m} className="flex min-h-11 items-center gap-3">
                <input
                  type="checkbox"
                  className="size-5 shrink-0 accent-[var(--gold,#c9a227)]"
                  checked={modes.includes(m)}
                  onChange={(e) =>
                    setModes((cur) =>
                      e.target.checked ? [...cur, m] : cur.filter((x) => x !== m),
                    )
                  }
                />
                <span className="type-body-sm text-ctx-body">{t(`mode.${m}`)}</span>
              </label>
            ))}
            {err("modes") ? (
              <p role="alert" className="type-body-sm text-ctx-error">
                {err("modes")}
              </p>
            ) : null}
          </fieldset>
          <Field label={t("description")}>
            {(f) => (
              <Textarea
                {...f}
                maxLength={1000}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            )}
          </Field>
          <Field label={t("descriptionHi")}>
            {(f) => (
              <Textarea
                {...f}
                maxLength={1000}
                lang="hi"
                value={descriptionHi}
                onChange={(e) => setDescriptionHi(e.target.value)}
              />
            )}
          </Field>
        </>
      ) : null}

      {kind === "puja_change_price" ? (
        <Field label={t("newPrice")} required error={err("price")} hint={t("priceHint")}>
          {(f) => (
            <Input
              {...f}
              inputMode="decimal"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
            />
          )}
        </Field>
      ) : null}

      {kind === "slot_cancel" ? (
        <p className="type-body-sm text-ctx-body">{t("slotCancelWarning")}</p>
      ) : null}

      {kind === "profile_change" ? (
        <>
          <Field
            label={t("description")}
            error={err("empty") ?? err("long")}
            hint={t("profileHint")}
          >
            {(f) => (
              <Textarea
                {...f}
                maxLength={1000}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            )}
          </Field>
          <Field label={t("descriptionHi")}>
            {(f) => (
              <Textarea
                {...f}
                maxLength={1000}
                lang="hi"
                value={descriptionHi}
                onChange={(e) => setDescriptionHi(e.target.value)}
              />
            )}
          </Field>
        </>
      ) : null}

      <Field
        label={t("reason")}
        required
        hint={t("reasonHint", { max: REASON_MAX })}
        error={reasonIssue ? t(`problem.${reasonIssue}`) : undefined}
      >
        {(f) => (
          <Textarea
            {...f}
            maxLength={REASON_MAX}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        )}
      </Field>

      {error ? <ErrorNotice>{error}</ErrorNotice> : null}
      <div className="flex flex-wrap gap-3">
        <Button type="submit" disabled={busy}>
          {busy ? t("sending") : t("submit")}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel} disabled={busy}>
          {t("cancel")}
        </Button>
      </div>
    </form>
  );
}

function AmountFields({
  value,
  onChange,
  error,
}: {
  value: AmountDraft;
  onChange: (next: AmountDraft) => void;
  error?: string;
}) {
  const t = useTranslations("templePortal.requestForm");
  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="mb-1 type-label text-ctx-heading">{t("amountKind")}</legend>
      <div className="flex flex-wrap gap-x-6">
        {(["fixed", "custom"] as const).map((m) => (
          <label key={m} className="flex min-h-11 items-center gap-3">
            <input
              type="radio"
              name="amount-mode"
              className="size-5 shrink-0 accent-[var(--gold,#c9a227)]"
              checked={value.mode === m}
              onChange={() => onChange({ ...value, mode: m })}
            />
            <span className="type-body-sm text-ctx-body">{t(`amountMode.${m}`)}</span>
          </label>
        ))}
      </div>
      {value.mode === "fixed" ? (
        <Field label={t("amount")} required error={error} hint={t("priceHint")}>
          {(f) => (
            <Input
              {...f}
              inputMode="decimal"
              value={value.amount}
              onChange={(e) => onChange({ ...value, amount: e.target.value })}
            />
          )}
        </Field>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t("min")} required error={error}>
            {(f) => (
              <Input
                {...f}
                inputMode="decimal"
                value={value.min}
                onChange={(e) => onChange({ ...value, min: e.target.value })}
              />
            )}
          </Field>
          <Field label={t("max")} required>
            {(f) => (
              <Input
                {...f}
                inputMode="decimal"
                value={value.max}
                onChange={(e) => onChange({ ...value, max: e.target.value })}
              />
            )}
          </Field>
        </div>
      )}
    </fieldset>
  );
}

function PujaTypePicker({
  catalog,
  value,
  onChange,
  error,
}: {
  catalog: Pick<CatalogLookupApi, "pujas">;
  value: string;
  onChange: (id: string) => void;
  error?: string;
}) {
  const t = useTranslations("templePortal.requestForm");
  const locale = useLocale();
  const describe = useIdentityErrorMessage();
  const [state, setState] = useState<
    | { status: "loading" }
    | { status: "ready"; items: PujaSummary[] }
    | { status: "error"; message: string }
  >({ status: "loading" });
  useEffect(() => {
    let cancelled = false;
    catalog.pujas().then(
      (items) => !cancelled && setState({ status: "ready", items }),
      (e: unknown) => !cancelled && setState({ status: "error", message: describe(e) }),
    );
    return () => {
      cancelled = true;
    };
  }, [catalog, describe]);

  if (state.status === "error") return <ErrorNotice>{state.message}</ErrorNotice>;
  return (
    <Field label={t("pujaType")} required error={error} hint={t("pujaTypeHint")}>
      {(f) => (
        <Select
          {...f}
          value={value}
          disabled={state.status === "loading"}
          onChange={(e) => onChange(e.target.value)}
        >
          <option value="">
            {state.status === "loading" ? t("loadingPujas") : t("choosePuja")}
          </option>
          {state.status === "ready"
            ? state.items.map((p) => (
                <option key={p.id} value={p.id}>
                  {locale === "hi" && p.nameHi ? p.nameHi : p.nameEn}
                </option>
              ))
            : null}
        </Select>
      )}
    </Field>
  );
}
