import { Ionicons } from "@expo/vector-icons";
import { useState, type ReactNode } from "react";
import { FlatList, Modal, Pressable, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Body, Button, TextButton } from "./ui";
import { radius, space, TARGET, useDesign } from "../lib/design";
import { useTA } from "../hooks/use-account";

/** Green confirmation line (web SuccessNotice). */
export function SuccessNote({ message }: { message: string | null | undefined }) {
  const { c, type } = useDesign();
  if (!message) return null;
  return (
    <View accessibilityRole="alert" style={{ flexDirection: "row", gap: space.sm, alignItems: "flex-start", backgroundColor: c.tint, borderRadius: radius.button, padding: space.md }}>
      <Ionicons name="checkmark-circle" size={20} color={c.success} />
      <Text style={[type("body"), { color: c.success, flex: 1 }]}>{message}</Text>
    </View>
  );
}

/** Warning / info panel with a soft tinted background. */
export function InfoPanel({ children, tone = "info" }: { children: ReactNode; tone?: "info" | "warning" | "error" }) {
  const { c } = useDesign();
  const color = tone === "error" ? c.error : tone === "warning" ? c.gold : c.info;
  return (
    <View accessibilityRole="alert" style={{ borderWidth: 1, borderColor: color, backgroundColor: c.tint, borderRadius: radius.button, padding: space.md, gap: space.sm }}>
      {children}
    </View>
  );
}

/** Label : value line used in detail cards. */
export function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View style={{ gap: 2 }}>
      <Body small muted>{label}</Body>
      {typeof children === "string" ? <Body>{children}</Body> : children}
    </View>
  );
}

/** Dropdown replacement: a field that opens a full-screen list (states, cities, relations). */
export function Picker<T extends string>({
  label, value, options, onChange, placeholder, error, display,
}: {
  label: string;
  value: T | "";
  options: readonly T[];
  onChange: (v: T) => void;
  placeholder: string;
  error?: string;
  display?: (v: T) => string;
}) {
  const { c, f, type } = useDesign();
  const { t } = useTA();
  const [open, setOpen] = useState(false);
  const show = (v: T) => (display ? display(v) : v);
  return (
    <View style={{ gap: space.xs }}>
      <Text style={[type("caption"), { color: c.textSecondary, fontFamily: f.bodyMedium }]}>{label}</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(true)}
        style={{ minHeight: TARGET, borderWidth: 1, borderColor: error ? c.error : c.line, borderRadius: radius.input, paddingHorizontal: space.lg, backgroundColor: c.card, flexDirection: "row", alignItems: "center" }}
      >
        <Text style={[type("body"), { flex: 1, color: value ? c.text : c.textMuted }]}>{value ? show(value) : placeholder}</Text>
        <Ionicons name="chevron-down" size={18} color={c.textMuted} />
      </Pressable>
      {error ? <Text style={[type("caption"), { color: c.error }]}>{error}</Text> : null}
      <Modal visible={open} animationType="slide" onRequestClose={() => setOpen(false)}>
        <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
          <View style={{ padding: space.lg, flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
            <Text style={[type("subtitle"), { color: c.text }]}>{label}</Text>
            <TextButton title={t("account.common.cancel")} onPress={() => setOpen(false)} />
          </View>
          <FlatList
            data={options as readonly T[]}
            keyExtractor={(o) => o}
            renderItem={({ item }) => (
              <Pressable
                accessibilityRole="button"
                onPress={() => { onChange(item); setOpen(false); }}
                style={{ minHeight: TARGET, paddingHorizontal: space.lg, justifyContent: "center", borderTopWidth: 1, borderTopColor: c.line, flexDirection: "row", alignItems: "center", gap: space.sm }}
              >
                <Text style={[type("body"), { flex: 1, color: c.text }]}>{show(item)}</Text>
                {item === value ? <Ionicons name="checkmark" size={20} color={c.action} /> : null}
              </Pressable>
            )}
          />
        </SafeAreaView>
      </Modal>
    </View>
  );
}

/** Inline destructive confirmation (web "Delete X? Yes / Keep" panel). */
export function ConfirmPanel({
  question, confirmTitle, keepTitle, busy, onConfirm, onKeep,
}: { question: string; confirmTitle: string; keepTitle: string; busy?: boolean; onConfirm: () => void; onKeep: () => void }) {
  const { c } = useDesign();
  return (
    <View accessibilityRole="alert" style={{ backgroundColor: c.tint, borderRadius: radius.button, padding: space.md, gap: space.sm }}>
      <Body small style={{ color: c.error }}>{question}</Body>
      <Button variant="danger" title={confirmTitle} busy={busy} onPress={onConfirm} />
      <Button variant="secondary" title={keepTitle} disabled={busy} onPress={onKeep} />
    </View>
  );
}

/** 1-5 star rating (48 dp targets). `value` 0 = none chosen. */
export function Stars({ value, onChange, label }: { value: number; onChange?: (n: number) => void; label: (n: number) => string }) {
  const { c } = useDesign();
  return (
    <View accessibilityRole="radiogroup" style={{ flexDirection: "row", gap: space.xs }}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Pressable
          key={n}
          accessibilityRole="radio"
          accessibilityLabel={label(n)}
          accessibilityState={{ selected: value === n, disabled: !onChange }}
          disabled={!onChange}
          onPress={() => onChange?.(n)}
          style={{ width: TARGET, height: TARGET, alignItems: "center", justifyContent: "center" }}
        >
          <Ionicons name={n <= value ? "star" : "star-outline"} size={32} color={n <= value ? c.saffron : c.textMuted} />
        </Pressable>
      ))}
    </View>
  );
}
