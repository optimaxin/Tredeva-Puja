import { useCallback, useState } from "react";
import { KeyboardAvoidingView, Modal, Platform, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { spacing } from "@tredeva/shared";
import { useTheme } from "@tredeva/app-kit";
import {
  REASON_MAX,
  buildOfferingChangeAmount,
  buildOfferingCreate,
  buildProfileChange,
  buildPujaChangePrice,
  buildPujaCreate,
  buildSlotCancel,
  reasonProblem,
  toCreateInput,
  type AmountDraft,
} from "../lib/requests";
import { VIEWING_MODES, type CatalogPuja, type PortalRequest, type RequestKind, type ViewingMode } from "../lib/types";
import { usePortal } from "../state/portal";
import { useAction, useLoad } from "../state/use-load";
import { pickName, useT } from "../strings";
import { ApprovalNote, LoadBoundary } from "./portal";
import { Banner, BigButton, CheckRow, ChoiceField, Field, H1 } from "./ui";

export interface RequestTarget {
  id: string;
  /** What the person sees ("Rudrabhishek", "Mon, 1 Dec 2026, 6:30 am"). */
  label: string;
  /** Rupees as text, to prefill a price (e.g. "1500"). */
  currentPrice?: string;
  currentAmount?: AmountDraft;
}

const emptyAmount: AmountDraft = { mode: "fixed", amount: "", min: "", max: "" };

/**
 * The form for a decision that needs administrator approval. One sheet for all six kinds: the kind picks the fields; the
 * payload comes from lib/requests.ts (pure, tested). The "this needs approval" note is always visible: nothing changes
 * until an administrator approves.
 */
export function RequestSheet({ visible, kind, target, onClose, onFiled }: { visible: boolean; kind: RequestKind; target?: RequestTarget; onClose: () => void; onFiled?: (r: PortalRequest) => void }) {
  const theme = useTheme();
  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={{ flex: 1, backgroundColor: theme.background }}>
        <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1 }}>
          <ScrollView contentContainerStyle={{ padding: spacing.lg }} keyboardShouldPersistTaps="handled">
            {/* The body mounts only while visible, so every opening starts with an empty form. */}
            {visible ? (
              <Body
                kind={kind}
                target={target}
                onCancel={onClose}
                onDone={(r) => {
                  onFiled?.(r);
                  onClose();
                }}
              />
            ) : null}
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </Modal>
  );
}

function Body({ kind, target, onDone, onCancel }: { kind: RequestKind; target?: RequestTarget; onDone: (r: PortalRequest) => void; onCancel: () => void }) {
  const { tp, err, locale } = useT();
  const theme = useTheme();
  const { api } = usePortal();
  const { busy, error, run } = useAction(err);
  const [shown, setShown] = useState(false);
  const [reason, setReason] = useState("");
  const [name, setName] = useState("");
  const [nameHi, setNameHi] = useState("");
  const [description, setDescription] = useState("");
  const [descriptionHi, setDescriptionHi] = useState("");
  const [amount, setAmount] = useState<AmountDraft>(target?.currentAmount ?? emptyAmount);
  const [pujaTypeId, setPujaTypeId] = useState("");
  const [price, setPrice] = useState(target?.currentPrice ?? "");
  const [capacity, setCapacity] = useState("");
  const [modes, setModes] = useState<ViewingMode[]>([]);

  const built = (() => {
    switch (kind) {
      case "offering_create":
        return buildOfferingCreate({ ...amount, name, nameHi, description, descriptionHi });
      case "offering_change_amount":
        return buildOfferingChangeAmount(amount);
      case "puja_create":
        return buildPujaCreate({ pujaTypeId, price, capacity, modes, description, descriptionHi });
      case "puja_change_price":
        return buildPujaChangePrice(price);
      case "slot_cancel":
        return buildSlotCancel();
      case "profile_change":
        return buildProfileChange({ description, descriptionHi });
    }
  })();
  const problem = shown && !built.ok ? String(built.problem) : null;
  const reasonIssue = shown ? reasonProblem(reason) : null;
  const e = (key: string) => (problem === key ? tp(`requestForm.problem.${key}`) : undefined);

  async function submit() {
    setShown(true);
    if (!built.ok || reasonProblem(reason)) return;
    const r = await run(() => api.requests.create(toCreateInput(kind, built.payload, reason, target?.id)));
    if (r.ok) onDone(r.value);
  }

  const descFields = (errKey?: string) => (
    <>
      <Field label={tp("requestForm.description")} value={description} onChangeText={setDescription} multiline maxLength={1000} autoCapitalize="sentences" error={errKey ? e(errKey) : undefined} hint={kind === "profile_change" ? tp("requestForm.profileHint") : undefined} />
      <Field label={tp("requestForm.descriptionHi")} value={descriptionHi} onChangeText={setDescriptionHi} multiline maxLength={1000} autoCapitalize="sentences" />
    </>
  );

  return (
    <View>
      <H1>{tp(`requestKind.${kind}`)}</H1>
      <Text style={{ color: theme.textMuted, fontSize: 15, marginBottom: spacing.md }}>{target ? tp("requestForm.forTarget", { target: target.label }) : tp(`requestForm.lead.${kind}`)}</Text>
      <ApprovalNote />

      {kind === "offering_create" ? (
        <>
          <Field label={tp("requestForm.name")} value={name} onChangeText={setName} maxLength={120} autoCapitalize="sentences" error={e("name") ?? e("slug")} />
          <Field label={tp("requestForm.nameHi")} value={nameHi} onChangeText={setNameHi} maxLength={120} autoCapitalize="sentences" />
          <AmountFields value={amount} onChange={setAmount} error={e("amount") ?? e("range")} />
          {descFields()}
        </>
      ) : null}

      {kind === "offering_change_amount" ? <AmountFields value={amount} onChange={setAmount} error={e("amount") ?? e("range")} /> : null}

      {kind === "puja_create" ? (
        <>
          <PujaTypePicker value={pujaTypeId} onChange={setPujaTypeId} error={e("puja")} locale={locale} />
          <Field label={tp("requestForm.price")} value={price} onChangeText={setPrice} keyboardType="decimal-pad" error={e("price")} hint={tp("requestForm.priceHint")} />
          <Field label={tp("requestForm.capacity")} value={capacity} onChangeText={setCapacity} keyboardType="number-pad" error={e("capacity")} hint={tp("requestForm.capacityHint")} />
          <Text style={{ color: theme.text, fontSize: 14, fontWeight: "600" }}>{tp("requestForm.modes")}</Text>
          {VIEWING_MODES.map((m) => (
            <CheckRow key={m} label={tp(`requestForm.mode.${m}`)} checked={modes.includes(m)} onChange={(on) => setModes((cur) => (on ? [...cur, m] : cur.filter((x) => x !== m)))} />
          ))}
          {e("modes") ? <Text style={{ color: theme.danger, fontSize: 13, marginBottom: spacing.sm }}>{e("modes")}</Text> : null}
          {descFields()}
        </>
      ) : null}

      {kind === "puja_change_price" ? <Field label={tp("requestForm.newPrice")} value={price} onChangeText={setPrice} keyboardType="decimal-pad" error={e("price")} hint={tp("requestForm.priceHint")} /> : null}

      {kind === "slot_cancel" ? <Banner tone="error">{tp("requestForm.slotCancelWarning")}</Banner> : null}

      {kind === "profile_change" ? descFields(problem === "empty" ? "empty" : "long") : null}

      <Field label={tp("requestForm.reason")} value={reason} onChangeText={setReason} multiline maxLength={REASON_MAX} autoCapitalize="sentences" hint={tp("requestForm.reasonHint", { max: REASON_MAX })} error={reasonIssue ? tp(`requestForm.problem.${reasonIssue}`) : undefined} />
      {error ? <Banner tone="error">{error}</Banner> : null}
      <BigButton label={busy ? tp("requestForm.sending") : tp("requestForm.submit")} busy={busy} onPress={() => void submit()} />
      <BigButton variant="secondary" label={tp("requestForm.cancel")} disabled={busy} onPress={onCancel} />
    </View>
  );
}

function AmountFields({ value, onChange, error }: { value: AmountDraft; onChange: (v: AmountDraft) => void; error?: string }) {
  const { tp } = useT();
  return (
    <View>
      <ChoiceField
        label={tp("requestForm.amountKind")}
        value={value.mode}
        onChange={(mode) => onChange({ ...value, mode })}
        options={[
          { value: "fixed", label: tp("requestForm.amountMode.fixed") },
          { value: "custom", label: tp("requestForm.amountMode.custom") },
        ]}
      />
      {value.mode === "fixed" ? (
        <Field label={tp("requestForm.amount")} value={value.amount} onChangeText={(amount) => onChange({ ...value, amount })} keyboardType="decimal-pad" error={error} hint={tp("requestForm.priceHint")} />
      ) : (
        <>
          <Field label={tp("requestForm.min")} value={value.min} onChangeText={(min) => onChange({ ...value, min })} keyboardType="decimal-pad" error={error} />
          <Field label={tp("requestForm.max")} value={value.max} onChangeText={(max) => onChange({ ...value, max })} keyboardType="decimal-pad" />
        </>
      )}
    </View>
  );
}

/** Choose a puja from the Tredeva Puja catalogue (public GET /pujas). */
function PujaTypePicker({ value, onChange, error, locale }: { value: string; onChange: (id: string) => void; error?: string; locale: string }) {
  const { tp } = useT();
  const { api } = usePortal();
  const [query, setQuery] = useState("");
  const load = useCallback(() => api.cataloguePujas(), [api]);
  const { state, reload } = useLoad(load);
  return (
    <View style={{ marginBottom: spacing.md }}>
      <Text style={{ fontSize: 14, fontWeight: "600", marginBottom: spacing.xs }}>{tp("requestForm.pujaType")}</Text>
      <LoadBoundary state={state} onRetry={reload}>
        {(items: CatalogPuja[]) => {
          const needle = query.trim().toLowerCase();
          const shownItems = (needle ? items.filter((p) => `${p.nameEn} ${p.nameHi}`.toLowerCase().includes(needle)) : items).slice(0, 12);
          const chosen = items.find((p) => p.id === value);
          return (
            <View>
              <Field label={tp("requestForm.choosePuja")} value={query} onChangeText={setQuery} hint={chosen ? pickName(chosen.nameEn, chosen.nameHi, locale) : tp("requestForm.pujaTypeHint")} error={error} />
              <ChoiceField label="" value={value} onChange={onChange} options={shownItems.map((p) => ({ value: p.id, label: pickName(p.nameEn, p.nameHi, locale) }))} />
            </View>
          );
        }}
      </LoadBoundary>
    </View>
  );
}

