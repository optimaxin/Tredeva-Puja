import type { ReactNode } from "react";
import { Pressable, Text, TextInput, View, type KeyboardTypeOptions } from "react-native";
import { radii, spacing, touchTargetLarge } from "@tredeva/shared";
import { useTheme } from "@tredeva/app-kit";

/** Form building blocks with large touch targets, used by the ported portal screens. */

export function Field({
  label,
  value,
  onChangeText,
  error,
  hint,
  keyboardType,
  maxLength,
  multiline,
  secure,
  autoCapitalize,
  required,
  editable = true,
  placeholder,
}: {
  label: string;
  value: string;
  onChangeText: (v: string) => void;
  error?: string | null;
  hint?: string;
  keyboardType?: KeyboardTypeOptions;
  maxLength?: number;
  multiline?: boolean;
  secure?: boolean;
  autoCapitalize?: "none" | "characters" | "sentences";
  required?: boolean;
  editable?: boolean;
  placeholder?: string;
}) {
  const theme = useTheme();
  return (
    <View style={{ marginBottom: spacing.md }}>
      <Text style={{ color: theme.text, fontSize: 16, fontWeight: "600", marginBottom: 4 }}>
        {label}
        {required ? " *" : ""}
      </Text>
      <TextInput
        accessibilityLabel={label}
        value={value}
        onChangeText={onChangeText}
        keyboardType={keyboardType}
        maxLength={maxLength}
        multiline={multiline}
        secureTextEntry={secure}
        autoCapitalize={autoCapitalize ?? "none"}
        autoCorrect={false}
        editable={editable}
        placeholder={placeholder}
        placeholderTextColor={theme.textMuted}
        style={{
          minHeight: touchTargetLarge + (multiline ? 48 : 0),
          fontSize: 18,
          color: theme.text,
          borderColor: error ? theme.danger : theme.border,
          borderWidth: 1,
          borderRadius: radii.md,
          paddingHorizontal: spacing.lg,
          paddingVertical: multiline ? spacing.md : 0,
          textAlignVertical: multiline ? "top" : "center",
          backgroundColor: theme.surface,
        }}
      />
      {hint && !error ? <Text style={{ color: theme.textMuted, fontSize: 14, marginTop: 4 }}>{hint}</Text> : null}
      {error ? <Text style={{ color: theme.danger, fontSize: 14, marginTop: 4 }}>{error}</Text> : null}
    </View>
  );
}

/** A selectable pill (single or multi select). */
export function Chip({ label, selected, onPress, disabled }: { label: string; selected: boolean; onPress: () => void; disabled?: boolean }) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected, disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={{
        minHeight: 48,
        justifyContent: "center",
        paddingHorizontal: spacing.lg,
        borderRadius: radii.pill,
        borderWidth: 1,
        borderColor: selected ? theme.primary : theme.border,
        backgroundColor: selected ? theme.primary : "transparent",
        opacity: disabled ? 0.5 : 1,
        marginRight: spacing.sm,
        marginBottom: spacing.sm,
      }}
    >
      <Text style={{ color: selected ? theme.onPrimary : theme.text, fontSize: 16, fontWeight: "600" }}>{label}</Text>
    </Pressable>
  );
}

export function ChipRow({ children }: { children: ReactNode }) {
  return <View style={{ flexDirection: "row", flexWrap: "wrap" }}>{children}</View>;
}

export function ProgressBar({ percent, label }: { percent: number; label: string }) {
  const theme = useTheme();
  const v = Math.min(100, Math.max(0, Math.round(percent)));
  return (
    <View accessibilityRole="progressbar" accessibilityLabel={label} accessibilityValue={{ min: 0, max: 100, now: v }} style={{ height: 12, borderRadius: 6, backgroundColor: theme.border, overflow: "hidden", marginVertical: spacing.sm }}>
      <View style={{ width: `${v}%`, height: 12, backgroundColor: theme.accent }} />
    </View>
  );
}

/** Tappable row that routes somewhere; used by the "More" menu. */
export function MenuRow({ label, hint, onPress, badge }: { label: string; hint?: string; onPress: () => void; badge?: string | number }) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: touchTargetLarge,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        backgroundColor: theme.surface,
        borderColor: theme.border,
        borderWidth: 1,
        borderRadius: radii.lg,
        padding: spacing.lg,
        marginBottom: spacing.sm,
        opacity: pressed ? 0.8 : 1,
      })}
    >
      <View style={{ flex: 1 }}>
        <Text style={{ color: theme.text, fontSize: 19, fontWeight: "600" }}>{label}</Text>
        {hint ? <Text style={{ color: theme.textMuted, fontSize: 14 }}>{hint}</Text> : null}
      </View>
      {badge !== undefined && badge !== 0 ? <Text style={{ color: theme.onPrimary, backgroundColor: theme.danger, borderRadius: 12, overflow: "hidden", paddingHorizontal: 8, marginRight: 8, fontSize: 14 }}>{badge}</Text> : null}
      <Text style={{ color: theme.textMuted, fontSize: 22 }}>›</Text>
    </Pressable>
  );
}
