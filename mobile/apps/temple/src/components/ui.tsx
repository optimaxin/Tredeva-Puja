import { useState, type ReactNode } from "react";
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type KeyboardTypeOptions,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { radii, spacing, touchTarget } from "@tredeva/shared";
import { useTheme } from "@tredeva/app-kit";

/** Temple app UI kit: plain RN views, 48dp targets, text always says what a colour means. */
export const TARGET = Math.max(touchTarget, 48);

export function Screen({ children, scroll = true, onRefresh, refreshing }: { children: ReactNode; scroll?: boolean; onRefresh?: () => void; refreshing?: boolean }) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const pad = { padding: spacing.lg, paddingBottom: spacing.xxl + insets.bottom };
  if (!scroll) return <View style={[{ flex: 1, backgroundColor: theme.background }, pad]}>{children}</View>;
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.background }}
      contentContainerStyle={pad}
      keyboardShouldPersistTaps="handled"
      refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} tintColor={theme.accent} /> : undefined}
    >
      {children}
    </ScrollView>
  );
}

export function H1({ children, style }: { children: ReactNode; style?: StyleProp<TextStyle> }) {
  const theme = useTheme();
  return (
    <Text accessibilityRole="header" style={[{ color: theme.text, fontSize: 24, fontWeight: "700", marginBottom: spacing.sm }, style]}>
      {children}
    </Text>
  );
}

export function H2({ children }: { children: ReactNode }) {
  const theme = useTheme();
  return (
    <Text accessibilityRole="header" style={{ color: theme.text, fontSize: 18, fontWeight: "700", marginTop: spacing.lg, marginBottom: spacing.sm }}>
      {children}
    </Text>
  );
}

export function Body({ children, muted, style }: { children: ReactNode; muted?: boolean; style?: StyleProp<TextStyle> }) {
  const theme = useTheme();
  return <Text style={[{ color: muted ? theme.textMuted : theme.text, fontSize: 15, lineHeight: 22 }, style]}>{children}</Text>;
}

export function Card({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const theme = useTheme();
  return (
    <View style={[{ backgroundColor: theme.surface, borderColor: theme.border, borderWidth: 1, borderRadius: radii.lg, padding: spacing.lg, marginBottom: spacing.md }, style]}>
      {children}
    </View>
  );
}

type Variant = "primary" | "secondary" | "danger" | "ghost";

export function BigButton({ label, onPress, variant = "primary", busy, disabled, compact }: { label: string; onPress: () => void; variant?: Variant; busy?: boolean; disabled?: boolean; compact?: boolean }) {
  const theme = useTheme();
  const bg = variant === "primary" ? theme.primary : variant === "danger" ? theme.danger : "transparent";
  const fg = variant === "secondary" || variant === "ghost" ? theme.text : theme.onPrimary;
  const off = disabled || busy;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!off, busy: !!busy }}
      disabled={off}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        compact ? styles.compact : null,
        { backgroundColor: bg, borderColor: variant === "secondary" ? theme.border : variant === "ghost" ? "transparent" : bg, opacity: off ? 0.5 : pressed ? 0.85 : 1 },
      ]}
    >
      {busy ? <ActivityIndicator color={fg} /> : <Text style={{ color: fg, fontSize: compact ? 15 : 17, fontWeight: "700", textAlign: "center" }}>{label}</Text>}
    </Pressable>
  );
}

export function Row({ label, value }: { label: string; value?: ReactNode }) {
  const theme = useTheme();
  if (value === null || value === undefined || value === "") return null;
  return (
    <View style={{ marginBottom: spacing.sm }}>
      <Text style={{ color: theme.textMuted, fontSize: 13 }}>{label}</Text>
      {typeof value === "string" || typeof value === "number" ? <Text style={{ color: theme.text, fontSize: 16 }}>{value}</Text> : value}
    </View>
  );
}

export function Banner({ tone, children }: { tone: "info" | "error" | "ok" | "warn"; children: ReactNode }) {
  const theme = useTheme();
  const color = tone === "error" ? theme.danger : tone === "ok" ? "#166534" : tone === "warn" ? "#854d0e" : theme.accent;
  return (
    <View accessibilityRole={tone === "error" ? "alert" : undefined} style={{ borderLeftWidth: 4, borderLeftColor: color, backgroundColor: theme.surface, padding: spacing.md, borderRadius: radii.md, marginBottom: spacing.md }}>
      <Text style={{ color: theme.text, fontSize: 15, lineHeight: 22 }}>{children}</Text>
    </View>
  );
}

export type Tone = "info" | "ok" | "warn" | "error" | "muted";

/** A labelled status chip: the text always says it, colour is never the only channel. */
export function Pill({ children, tone = "info" }: { children: ReactNode; tone?: Tone }) {
  const theme = useTheme();
  const color = tone === "ok" ? "#166534" : tone === "warn" ? "#854d0e" : tone === "error" ? theme.danger : tone === "muted" ? theme.textMuted : theme.accent;
  return (
    <Text style={{ color, borderColor: color, borderWidth: 1, borderRadius: radii.pill, paddingHorizontal: spacing.md, paddingVertical: 2, fontSize: 13, alignSelf: "flex-start", overflow: "hidden", marginRight: spacing.sm, marginBottom: spacing.xs }}>{children}</Text>
  );
}

export function Loading({ label }: { label: string }) {
  const theme = useTheme();
  return (
    <View style={{ padding: spacing.xl, alignItems: "center" }}>
      <ActivityIndicator color={theme.accent} />
      <Text style={{ color: theme.textMuted, marginTop: spacing.sm, fontSize: 15 }}>{label}</Text>
    </View>
  );
}

export function Splash() {
  const theme = useTheme();
  return (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: theme.background }}>
      <ActivityIndicator color={theme.accent} size="large" />
    </View>
  );
}

/** A labelled text input with hint and error (mirrors the web Field). */
export function Field({
  label,
  value,
  onChangeText,
  hint,
  error,
  placeholder,
  secure,
  multiline,
  keyboardType,
  autoCapitalize = "none",
  maxLength,
  autoComplete,
}: {
  label: string;
  value: string;
  onChangeText: (v: string) => void;
  hint?: string;
  error?: string | null;
  placeholder?: string;
  secure?: boolean;
  multiline?: boolean;
  keyboardType?: KeyboardTypeOptions;
  autoCapitalize?: "none" | "sentences";
  maxLength?: number;
  autoComplete?: "email" | "password" | "new-password" | "current-password" | "off";
}) {
  const theme = useTheme();
  return (
    <View style={{ marginBottom: spacing.md }}>
      <Text style={{ color: theme.text, fontSize: 14, fontWeight: "600", marginBottom: spacing.xs }}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={theme.textMuted}
        secureTextEntry={secure}
        multiline={multiline}
        keyboardType={keyboardType}
        autoCapitalize={autoCapitalize}
        autoCorrect={false}
        maxLength={maxLength}
        autoComplete={autoComplete}
        style={{
          minHeight: multiline ? 96 : TARGET,
          textAlignVertical: multiline ? "top" : "center",
          fontSize: 16,
          color: theme.text,
          borderColor: error ? theme.danger : theme.border,
          borderWidth: 1,
          borderRadius: radii.md,
          paddingHorizontal: spacing.md,
          paddingVertical: multiline ? spacing.sm : 0,
          backgroundColor: theme.surface,
        }}
      />
      {error ? (
        <Text accessibilityRole="alert" style={{ color: theme.danger, fontSize: 13, marginTop: spacing.xs }}>
          {error}
        </Text>
      ) : hint ? (
        <Text style={{ color: theme.textMuted, fontSize: 13, marginTop: spacing.xs }}>{hint}</Text>
      ) : null}
    </View>
  );
}

/** A single selectable chip (filters, presets). */
export function Chip({ label, selected, onPress }: { label: string; selected?: boolean; onPress: () => void }) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: !!selected }}
      onPress={onPress}
      style={{
        minHeight: 40,
        justifyContent: "center",
        paddingHorizontal: spacing.md,
        borderRadius: radii.pill,
        borderWidth: 1,
        borderColor: selected ? theme.primary : theme.border,
        backgroundColor: selected ? theme.primary : "transparent",
        marginRight: spacing.sm,
        marginBottom: spacing.sm,
      }}
    >
      <Text style={{ color: selected ? theme.onPrimary : theme.text, fontSize: 14, fontWeight: selected ? "700" : "500" }}>{label}</Text>
    </Pressable>
  );
}

/** A single-choice filter as a wrapped chip row with a label (the web Select). `options[0]` is usually "Any". */
export function ChoiceField<V extends string>({ label, value, options, onChange }: { label: string; value: V; options: { value: V; label: string }[]; onChange: (v: V) => void }) {
  const theme = useTheme();
  return (
    <View style={{ marginBottom: spacing.sm }}>
      {label ? <Text style={{ color: theme.textMuted, fontSize: 13, marginBottom: spacing.xs }}>{label}</Text> : null}
      <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
        {options.map((o) => (
          <Chip key={o.value} label={o.label} selected={o.value === value} onPress={() => onChange(o.value)} />
        ))}
      </View>
    </View>
  );
}

/** A checkbox row (multi-choice). */
export function CheckRow({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  const theme = useTheme();
  return (
    <Pressable accessibilityRole="checkbox" accessibilityState={{ checked }} onPress={() => onChange(!checked)} style={{ minHeight: TARGET, flexDirection: "row", alignItems: "center" }}>
      <View style={{ width: 24, height: 24, borderRadius: 6, borderWidth: 2, borderColor: theme.primary, backgroundColor: checked ? theme.primary : "transparent", alignItems: "center", justifyContent: "center", marginRight: spacing.md }}>
        {checked ? <Text style={{ color: theme.onPrimary, fontSize: 16, lineHeight: 18 }}>✓</Text> : null}
      </View>
      <Text style={{ color: theme.text, fontSize: 16, flex: 1 }}>{label}</Text>
    </Pressable>
  );
}

/** Collapsible-free wrapper that tracks a "shown" flag: errors appear only after the first submit. */
export function useShown(): [boolean, () => void] {
  const [shown, setShown] = useState(false);
  return [shown, () => setShown(true)];
}

const styles = StyleSheet.create({
  button: { minHeight: TARGET, borderRadius: radii.pill, borderWidth: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.xl, paddingVertical: spacing.sm, marginBottom: spacing.md },
  compact: { paddingHorizontal: spacing.lg, marginRight: spacing.sm },
});
