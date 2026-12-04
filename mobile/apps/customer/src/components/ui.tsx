import type { ReactNode } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type TextInputProps, type ViewStyle } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useTheme } from "@tredeva/app-kit";
import { radii, spacing, touchTarget } from "@tredeva/shared";
import type { StatusTone } from "../lib/status";
import { useT } from "../hooks/use-customer";

export function Screen({ children, scroll = true, padded = true }: { children: ReactNode; scroll?: boolean; padded?: boolean }) {
  const theme = useTheme();
  const body = padded ? { padding: spacing.lg, gap: spacing.md } : undefined;
  return (
    <SafeAreaView edges={["bottom"]} style={{ flex: 1, backgroundColor: theme.background }}>
      {scroll ? (
        <ScrollView contentContainerStyle={body} keyboardShouldPersistTaps="handled">
          {children}
        </ScrollView>
      ) : (
        <View style={[{ flex: 1 }, body]}>{children}</View>
      )}
    </SafeAreaView>
  );
}

export function H1({ children }: { children: ReactNode }) {
  const theme = useTheme();
  return (
    <Text accessibilityRole="header" style={{ color: theme.text, fontSize: 26, fontWeight: "600" }}>
      {children}
    </Text>
  );
}

export function Body({ children, muted, small, bold, style }: { children: ReactNode; muted?: boolean; small?: boolean; bold?: boolean; style?: object }) {
  const theme = useTheme();
  return (
    <Text style={[{ color: muted ? theme.textMuted : theme.text, fontSize: small ? 13 : 16, fontWeight: bold ? "600" : "400", lineHeight: small ? 18 : 23 }, style]}>
      {children}
    </Text>
  );
}

export function Card({ children, onPress, style, label }: { children: ReactNode; onPress?: () => void; style?: ViewStyle; label?: string }) {
  const theme = useTheme();
  const base: ViewStyle = { backgroundColor: theme.surface, borderColor: theme.border, borderWidth: StyleSheet.hairlineWidth, borderRadius: radii.lg, padding: spacing.lg, gap: spacing.sm };
  if (!onPress) return <View style={[base, style]}>{children}</View>;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={({ pressed }) => [base, style, pressed && { opacity: 0.8 }]}>
      {children}
    </Pressable>
  );
}

export function Button({
  title, onPress, disabled, busy, variant = "primary", testID,
}: { title: string; onPress: () => void; disabled?: boolean; busy?: boolean; variant?: "primary" | "secondary" | "danger"; testID?: string }) {
  const theme = useTheme();
  const off = disabled || busy;
  const bg = variant === "primary" ? theme.primary : variant === "danger" ? theme.danger : "transparent";
  const fg = variant === "secondary" ? theme.text : theme.onPrimary;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!off, busy: !!busy }}
      disabled={off}
      onPress={onPress}
      style={{ minHeight: touchTarget, borderRadius: radii.pill, backgroundColor: bg, borderWidth: variant === "secondary" ? StyleSheet.hairlineWidth : 0, borderColor: theme.border, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.xl, opacity: off ? 0.5 : 1 }}
    >
      {busy ? <ActivityIndicator color={fg} /> : <Text style={{ color: fg, fontWeight: "600", fontSize: 16 }}>{title}</Text>}
    </Pressable>
  );
}

export function Chip({ title, selected, onPress, disabled }: { title: string; selected?: boolean; onPress: () => void; disabled?: boolean }) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: !!selected, disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={{ minHeight: touchTarget, justifyContent: "center", paddingHorizontal: spacing.lg, borderRadius: radii.pill, borderWidth: StyleSheet.hairlineWidth, borderColor: selected ? theme.primary : theme.border, backgroundColor: selected ? theme.primary : theme.surface, opacity: disabled ? 0.4 : 1 }}
    >
      <Text style={{ color: selected ? theme.onPrimary : theme.text, fontWeight: "500" }}>{title}</Text>
    </Pressable>
  );
}

export function Field({ label, ...props }: TextInputProps & { label: string }) {
  const theme = useTheme();
  return (
    <View style={{ gap: spacing.xs }}>
      <Text style={{ color: theme.textMuted, fontSize: 13 }}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={theme.textMuted}
        {...props}
        style={[{ minHeight: touchTarget, color: theme.text, borderColor: theme.border, borderWidth: StyleSheet.hairlineWidth, borderRadius: radii.md, paddingHorizontal: spacing.lg, backgroundColor: theme.surface }, props.multiline && { minHeight: 96, paddingTop: spacing.md, textAlignVertical: "top" }]}
      />
    </View>
  );
}

export function Row({ children, wrap }: { children: ReactNode; wrap?: boolean }) {
  return <View style={{ flexDirection: "row", gap: spacing.sm, flexWrap: wrap ? "wrap" : "nowrap", alignItems: "center" }}>{children}</View>;
}

const toneColor = (tone: StatusTone, theme: ReturnType<typeof useTheme>) =>
  tone === "success" ? "#166534" : tone === "warning" ? "#854d0e" : tone === "error" ? theme.danger : tone === "info" ? theme.accent : theme.textMuted;

export function Badge({ title, tone }: { title: string; tone: StatusTone }) {
  const theme = useTheme();
  const c = toneColor(tone, theme);
  return (
    <View style={{ alignSelf: "flex-start", borderColor: c, borderWidth: 1, borderRadius: radii.pill, paddingHorizontal: spacing.md, paddingVertical: 2 }}>
      <Text style={{ color: c, fontSize: 12, fontWeight: "600" }}>{title}</Text>
    </View>
  );
}

export function Loading({ label }: { label?: string }) {
  const theme = useTheme();
  const { t } = useT();
  return (
    <View accessibilityRole="progressbar" accessibilityLabel={label ?? t("common.loading")} style={{ padding: spacing.xl, alignItems: "center" }}>
      <ActivityIndicator color={theme.primary} />
    </View>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  const theme = useTheme();
  const { t } = useT();
  return (
    <View accessibilityRole="alert" style={{ padding: spacing.lg, gap: spacing.md }}>
      <Text style={{ color: theme.danger }}>{message}</Text>
      {onRetry ? <Button variant="secondary" title={t("account.common.retry")} onPress={onRetry} /> : null}
    </View>
  );
}

export function Empty({ title, body }: { title: string; body?: string }) {
  return (
    <View style={{ padding: spacing.xl, gap: spacing.xs, alignItems: "center" }}>
      <Body bold>{title}</Body>
      {body ? <Body muted small>{body}</Body> : null}
    </View>
  );
}
