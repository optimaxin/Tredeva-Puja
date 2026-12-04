import { useEffect, useState, type ReactNode } from "react";
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View, type StyleProp, type TextStyle, type ViewStyle } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { radii, spacing, touchTargetLarge } from "@tredeva/shared";
import { useTheme } from "@tredeva/app-kit";

/** Pandit UI kit: big text, big targets (56dp), strong contrast. Everything is a plain RN view. */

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
    <Text accessibilityRole="header" style={[{ color: theme.text, fontSize: 28, fontWeight: "700", marginBottom: spacing.md }, style]}>
      {children}
    </Text>
  );
}

export function H2({ children }: { children: ReactNode }) {
  const theme = useTheme();
  return (
    <Text accessibilityRole="header" style={{ color: theme.text, fontSize: 21, fontWeight: "700", marginTop: spacing.lg, marginBottom: spacing.sm }}>
      {children}
    </Text>
  );
}

export function Body({ children, muted, style }: { children: ReactNode; muted?: boolean; style?: StyleProp<TextStyle> }) {
  const theme = useTheme();
  return <Text style={[{ color: muted ? theme.textMuted : theme.text, fontSize: 17, lineHeight: 25 }, style]}>{children}</Text>;
}

export function Card({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const theme = useTheme();
  return (
    <View style={[{ backgroundColor: theme.surface, borderColor: theme.border, borderWidth: 1, borderRadius: radii.lg, padding: spacing.lg, marginBottom: spacing.md }, style]}>
      {children}
    </View>
  );
}

type Variant = "primary" | "secondary" | "danger";

export function BigButton({
  label,
  onPress,
  variant = "primary",
  busy,
  disabled,
  hint,
}: {
  label: string;
  onPress: () => void;
  variant?: Variant;
  busy?: boolean;
  disabled?: boolean;
  hint?: string;
}) {
  const theme = useTheme();
  const bg = variant === "primary" ? theme.primary : variant === "danger" ? theme.danger : "transparent";
  const fg = variant === "secondary" ? theme.text : theme.onPrimary;
  const off = disabled || busy;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={{ disabled: !!off, busy: !!busy }}
      disabled={off}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: bg, borderColor: variant === "secondary" ? theme.border : bg, opacity: off ? 0.5 : pressed ? 0.85 : 1 },
      ]}
    >
      {busy ? <ActivityIndicator color={fg} /> : <Text style={{ color: fg, fontSize: 19, fontWeight: "700", textAlign: "center" }}>{label}</Text>}
    </Pressable>
  );
}

export function Row({ label, value }: { label: string; value?: string | null }) {
  const theme = useTheme();
  if (!value) return null;
  return (
    <View style={{ marginBottom: spacing.sm }}>
      <Text style={{ color: theme.textMuted, fontSize: 14 }}>{label}</Text>
      <Text style={{ color: theme.text, fontSize: 18 }}>{value}</Text>
    </View>
  );
}

export function Banner({ tone, children }: { tone: "info" | "error" | "ok"; children: ReactNode }) {
  const theme = useTheme();
  const color = tone === "error" ? theme.danger : tone === "ok" ? "#166534" : theme.accent;
  return (
    <View accessibilityRole={tone === "error" ? "alert" : undefined} style={{ borderLeftWidth: 4, borderLeftColor: color, backgroundColor: theme.surface, padding: spacing.md, borderRadius: radii.md, marginBottom: spacing.md }}>
      <Text style={{ color: theme.text, fontSize: 16, lineHeight: 23 }}>{children}</Text>
    </View>
  );
}

export function Pill({ children, tone = "info" }: { children: ReactNode; tone?: "info" | "ok" | "warn" | "error" }) {
  const theme = useTheme();
  const color = tone === "ok" ? "#166534" : tone === "warn" ? "#854d0e" : tone === "error" ? theme.danger : theme.accent;
  return (
    <Text style={{ color, borderColor: color, borderWidth: 1, borderRadius: radii.pill, paddingHorizontal: spacing.md, paddingVertical: 2, fontSize: 14, alignSelf: "flex-start", overflow: "hidden" }}>{children}</Text>
  );
}

export function Loading({ label }: { label: string }) {
  const theme = useTheme();
  return (
    <View style={{ padding: spacing.xl, alignItems: "center" }}>
      <ActivityIndicator color={theme.accent} />
      <Text style={{ color: theme.textMuted, marginTop: spacing.sm, fontSize: 16 }}>{label}</Text>
    </View>
  );
}

/** Re-renders every `ms`; for countdowns. */
export function useNow(ms = 1000): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

const styles = StyleSheet.create({
  button: { minHeight: touchTargetLarge, borderRadius: radii.pill, borderWidth: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.xl, paddingVertical: spacing.md, marginBottom: spacing.md },
});

export function Splash() {
  const theme = useTheme();
  return (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: theme.background }}>
      <ActivityIndicator color={theme.accent} size="large" />
    </View>
  );
}
