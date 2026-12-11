import { Ionicons } from "@expo/vector-icons";
import { useEffect, useRef, type ReactNode } from "react";
import { ActivityIndicator, Animated, Image, Pressable, ScrollView, Text, TextInput, View, type TextInputProps, type ViewStyle } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { SafeAreaView } from "react-native-safe-area-context";
import { radius, space, TARGET, useDesign } from "../lib/design";
import type { StatusTone } from "../lib/status";
import { useT } from "../hooks/use-customer";

/** Screen shell on the ivory base, 16 dp side padding (DESIGN.md §5.3). */
export function Screen({ children, scroll = true, padded = true }: { children: ReactNode; scroll?: boolean; padded?: boolean }) {
  const { c } = useDesign();
  const body = padded ? { padding: space.lg, gap: space.md } : undefined;
  return (
    <SafeAreaView edges={["bottom"]} style={{ flex: 1, backgroundColor: c.bg }}>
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

/** 28/40 serif, for the one headline on a screen. */
export function Display({ children }: { children: ReactNode }) {
  const { c, type } = useDesign();
  return (
    <Text accessibilityRole="header" style={[type("display"), { color: c.text }]}>
      {children}
    </Text>
  );
}

/** 22/32 serif screen or step title. */
export function H1({ children }: { children: ReactNode }) {
  const { c, type } = useDesign();
  return (
    <Text accessibilityRole="header" style={[type("title"), { color: c.text }]}>
      {children}
    </Text>
  );
}

/** 18/28 section heading. */
export function H2({ children }: { children: ReactNode }) {
  const { c, type } = useDesign();
  return (
    <Text accessibilityRole="header" style={[type("subtitle"), { color: c.text }]}>
      {children}
    </Text>
  );
}

export function Body({ children, muted, small, bold, style }: { children: ReactNode; muted?: boolean; small?: boolean; bold?: boolean; style?: object }) {
  const { c, f, type } = useDesign();
  return (
    <Text style={[type(small ? "caption" : "body"), { color: muted ? c.textMuted : c.text }, bold && { fontFamily: f.bodyBold }, style]}>
      {children}
    </Text>
  );
}

/** Cards use a 1 dp `line` border and no shadow: flat suits low-end GPUs (§5.3). */
export function Card({ children, onPress, style, label }: { children: ReactNode; onPress?: () => void; style?: ViewStyle; label?: string }) {
  const { c } = useDesign();
  const base: ViewStyle = { backgroundColor: c.card, borderColor: c.line, borderWidth: 1, borderRadius: radius.card, padding: space.lg, gap: space.sm };
  if (!onPress) return <View style={[base, style]}>{children}</View>;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={({ pressed }) => [base, style, pressed && { opacity: 0.88 }]}>
      {children}
    </Pressable>
  );
}

/**
 * Primary: 52 dp, maroon, white label, 12 dp radius, one per block. Secondary: same size with a 1.5 dp maroon border.
 * A disabled button can say why (`reason`), shown below it, never silently greyed out.
 */
export function Button({
  title, onPress, disabled, busy, variant = "primary", testID, reason,
}: { title: string; onPress: () => void; disabled?: boolean; busy?: boolean; variant?: "primary" | "secondary" | "danger"; testID?: string; reason?: string }) {
  const { c, f, type } = useDesign();
  const off = disabled || busy;
  const bg = variant === "primary" ? c.action : "transparent";
  const fg = variant === "primary" ? c.onAction : variant === "danger" ? c.error : c.action;
  const border = variant === "danger" ? c.error : c.action;
  return (
    <View style={{ gap: space.xs }}>
      <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={title}
        accessibilityState={{ disabled: !!off, busy: !!busy }}
        disabled={off}
        onPress={onPress}
        style={({ pressed }) => ({ minHeight: 52, borderRadius: radius.button, backgroundColor: bg, borderWidth: variant === "primary" ? 0 : 1.5, borderColor: border, alignItems: "center", justifyContent: "center", paddingHorizontal: space.xl, opacity: off ? 0.5 : pressed ? 0.88 : 1 })}
      >
        {busy ? <ActivityIndicator color={fg} /> : <Text style={[type("label"), { color: fg, fontFamily: f.bodyBold }]}>{title}</Text>}
      </Pressable>
      {disabled && reason ? <Text style={[type("caption"), { color: c.textMuted, textAlign: "center" }]}>{reason}</Text> : null}
    </View>
  );
}

/** Text button: maroon label, 48 dp target. */
export function TextButton({ title, onPress }: { title: string; onPress: () => void }) {
  const { c, type } = useDesign();
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={{ minHeight: TARGET, justifyContent: "center", alignSelf: "flex-start", paddingHorizontal: space.xs }}>
      <Text style={[type("label"), { color: c.action }]}>{title}</Text>
    </Pressable>
  );
}

/** 36 dp filter chip with a check icon when on (meaning is never colour alone). The hit area is padded to 48 dp. */
export function Chip({ title, selected, onPress, disabled }: { title: string; selected?: boolean; onPress: () => void; disabled?: boolean }) {
  const { c, f, type } = useDesign();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: !!selected, disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      hitSlop={{ top: 6, bottom: 6 }}
      style={{ minHeight: 36, flexDirection: "row", alignItems: "center", gap: space.xs, paddingHorizontal: space.md, borderRadius: radius.input, borderWidth: 1, borderColor: selected ? c.action : c.line, backgroundColor: selected ? c.tint : c.card, opacity: disabled ? 0.4 : 1 }}
    >
      {selected ? <Ionicons name="checkmark" size={16} color={c.action} /> : null}
      <Text style={[type("caption"), { color: selected ? c.action : c.text, fontFamily: selected ? f.bodyBold : f.bodyMedium }]}>{title}</Text>
    </Pressable>
  );
}

export function Field({ label, ...props }: TextInputProps & { label: string }) {
  const { c, f, type } = useDesign();
  return (
    <View style={{ gap: space.xs }}>
      <Text style={[type("caption"), { color: c.textSecondary, fontFamily: f.bodyMedium }]}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={c.textMuted}
        {...props}
        style={[{ minHeight: TARGET, color: c.text, borderColor: c.line, borderWidth: 1, borderRadius: radius.input, paddingHorizontal: space.lg, backgroundColor: c.card, fontFamily: f.body, fontSize: 16 }, props.multiline && { minHeight: 96, paddingTop: space.md, textAlignVertical: "top" }]}
      />
    </View>
  );
}

export function Row({ children, wrap }: { children: ReactNode; wrap?: boolean }) {
  return <View style={{ flexDirection: "row", gap: space.sm, flexWrap: wrap ? "wrap" : "nowrap", alignItems: "center" }}>{children}</View>;
}

const TONES: Record<StatusTone, { icon: keyof typeof Ionicons.glyphMap; key: "success" | "gold" | "error" | "info" | "textMuted" }> = {
  success: { icon: "checkmark-circle", key: "success" },
  warning: { icon: "time", key: "gold" },
  error: { icon: "alert-circle", key: "error" },
  info: { icon: "information-circle", key: "info" },
  neutral: { icon: "ellipse-outline", key: "textMuted" },
};

/** Status pill: colour + icon + word, so state never depends on colour alone (§5.1). */
export function Badge({ title, tone }: { title: string; tone: StatusTone }) {
  const { c, f, type } = useDesign();
  const t = TONES[tone];
  const color = c[t.key];
  return (
    <View style={{ alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: space.xs, backgroundColor: c.tint, borderRadius: radius.full, paddingHorizontal: space.md, paddingVertical: 2 }}>
      <Ionicons name={t.icon} size={14} color={color} />
      <Text style={[type("caption"), { color, fontFamily: f.bodyBold }]}>{title}</Text>
    </View>
  );
}

/** Grey block with a gentle fade (150-250 ms class motion, no looping on commerce content). */
export function Skeleton({ width = "100%", height = 16 }: { width?: number | `${number}%`; height?: number }) {
  const { c } = useDesign();
  const o = useRef(new Animated.Value(0.55)).current;
  useEffect(() => {
    const loop = Animated.loop(Animated.sequence([Animated.timing(o, { toValue: 1, duration: 700, useNativeDriver: true }), Animated.timing(o, { toValue: 0.55, duration: 700, useNativeDriver: true })]));
    loop.start();
    return () => loop.stop();
  }, [o]);
  return <Animated.View style={{ width, height, borderRadius: radius.input, backgroundColor: c.tint, opacity: o }} />;
}

/** Skeleton blocks shaped like a card, instead of a bare spinner. */
export function Loading({ label }: { label?: string }) {
  const { t } = useT();
  return (
    <View accessibilityRole="progressbar" accessibilityLabel={label ?? t("common.loading")} style={{ gap: space.md, paddingVertical: space.lg }}>
      {[0, 1, 2].map((i) => (
        <View key={i} style={{ gap: space.sm }}>
          <Skeleton width="55%" height={20} />
          <Skeleton height={14} />
          <Skeleton width="30%" height={14} />
        </View>
      ))}
    </View>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  const { c, type } = useDesign();
  const { t } = useT();
  return (
    <View accessibilityRole="alert" style={{ padding: space.lg, gap: space.md }}>
      <View style={{ flexDirection: "row", gap: space.sm, alignItems: "flex-start" }}>
        <Ionicons name="alert-circle" size={20} color={c.error} />
        <Text style={[type("body"), { color: c.error, flex: 1 }]}>{message}</Text>
      </View>
      {onRetry ? <Button variant="secondary" title={t("account.common.retry")} onPress={onRetry} /> : null}
    </View>
  );
}

/** Empty state: one sentence, one action (§6). */
export function Empty({ title, body, action }: { title: string; body?: string; action?: { title: string; onPress: () => void } }) {
  const { c } = useDesign();
  return (
    <View style={{ padding: space.xl, gap: space.sm, alignItems: "center" }}>
      <Ionicons name="flower-outline" size={32} color={c.gold} />
      <Body bold style={{ textAlign: "center" }}>{title}</Body>
      {body ? <Body muted small style={{ textAlign: "center" }}>{body}</Body> : null}
      {action ? <View style={{ alignSelf: "stretch" }}><Button variant="secondary" title={action.title} onPress={action.onPress} /></View> : null}
    </View>
  );
}

/** Price (20/28 bold) with the tax line beneath: the whole price is visible before the cart (§6, §8). */
export function PriceBlock({ price, note }: { price: string; note?: string }) {
  const { c, type } = useDesign();
  return (
    <View>
      <Text style={[type("price"), { color: c.text }]}>{price}</Text>
      {note ? <Text style={[type("caption"), { color: c.textMuted }]}>{note}</Text> : null}
    </View>
  );
}

/** Quiet row of promises under a block; text plus icon, never decoration. */
export function TrustRow({ items }: { items: string[] }) {
  const { c, type } = useDesign();
  return (
    <View style={{ gap: space.xs, paddingVertical: space.sm }}>
      {items.map((s) => (
        <View key={s} style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
          <Ionicons name="checkmark-circle-outline" size={18} color={c.success} />
          <Text style={[type("caption"), { color: c.textSecondary, flex: 1 }]}>{s}</Text>
        </View>
      ))}
    </View>
  );
}

/** Faint rangoli rings (6% opacity, §5.4). Decoration only: sits behind no small text. */
export function Mandala({ size = 220, color, style }: { size?: number; color: string; style?: ViewStyle }) {
  const rings = [1, 0.78, 0.56, 0.34];
  return (
    <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[{ width: size, height: size, alignItems: "center", justifyContent: "center", opacity: 0.1 }, style]}>
      {rings.map((k, i) => (
        <View key={i} style={{ position: "absolute", width: size * k, height: size * k, borderRadius: size, borderWidth: i % 2 ? 6 : 1.5, borderColor: color, borderStyle: i % 2 ? "solid" : "dashed" }} />
      ))}
      <Ionicons name="flower-outline" size={size * 0.24} color={color} />
    </View>
  );
}

/** Puja image with a warm fallback tile when there is none (never a deity pattern, §3.8). */
export function PujaArt({ uri, height = 132, radiusTop = true }: { uri: string | null; height?: number; radiusTop?: boolean }) {
  const { c } = useDesign();
  const corner = radiusTop ? { borderTopLeftRadius: radius.card - 1, borderTopRightRadius: radius.card - 1 } : { borderRadius: radius.button };
  if (uri) return <Image accessibilityIgnoresInvertColors source={{ uri }} resizeMode="cover" style={[{ width: "100%", height, backgroundColor: c.tint }, corner]} />;
  return (
    <LinearGradient colors={["#0d0a2e", "#1b1464", "#2d1f8e"]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[{ height, alignItems: "center", justifyContent: "center", overflow: "hidden" }, corner]}>
      <Mandala size={height * 1.6} color="#c9a84c" style={{ position: "absolute" }} />
      <View style={{ width: 56, height: 56, borderRadius: 28, backgroundColor: "rgba(255,255,255,0.08)", borderWidth: 1, borderColor: "rgba(201,168,76,0.5)", alignItems: "center", justifyContent: "center" }}>
        <Ionicons name="flame" size={28} color="#e0c068" />
      </View>
    </LinearGradient>
  );
}

/** Small mode label (At home / Online) with an icon. */
export function ModePill({ icon, title }: { icon: keyof typeof Ionicons.glyphMap; title: string }) {
  const { c, f, type } = useDesign();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: space.xs, backgroundColor: c.tint, borderRadius: radius.full, paddingHorizontal: space.sm, paddingVertical: 2 }}>
      <Ionicons name={icon} size={13} color={c.textSecondary} />
      <Text style={[type("caption"), { color: c.textSecondary, fontFamily: f.bodyMedium }]}>{title}</Text>
    </View>
  );
}

/** Settings-style row: icon tile, label, optional value, chevron. 56 dp tall. */
export function ListRow({ icon, title, value, onPress, danger }: { icon: keyof typeof Ionicons.glyphMap; title: string; value?: string; onPress?: () => void; danger?: boolean }) {
  const { c, type } = useDesign();
  const color = danger ? c.error : c.text;
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => ({ minHeight: 56, flexDirection: "row", alignItems: "center", gap: space.md, paddingHorizontal: space.lg, opacity: pressed ? 0.8 : 1 })}>
      <View style={{ width: 36, height: 36, borderRadius: radius.button, backgroundColor: c.tint, alignItems: "center", justifyContent: "center" }}>
        <Ionicons name={icon} size={20} color={danger ? c.error : c.action} />
      </View>
      <Text style={[type("body"), { color, flex: 1 }]}>{title}</Text>
      {value ? <Text style={[type("caption"), { color: c.textMuted }]}>{value}</Text> : null}
      <Ionicons name="chevron-forward" size={18} color={c.textMuted} />
    </Pressable>
  );
}

/** Grouped card holding rows separated by hairlines. */
export function Group({ children }: { children: ReactNode }) {
  const { c } = useDesign();
  const rows = Array.isArray(children) ? children.filter(Boolean) : [children];
  return (
    <View style={{ backgroundColor: c.card, borderColor: c.line, borderWidth: 1, borderRadius: radius.card, overflow: "hidden" }}>
      {rows.map((r, i) => (
        <View key={i} style={i > 0 ? { borderTopWidth: 1, borderTopColor: c.line } : undefined}>{r}</View>
      ))}
    </View>
  );
}
