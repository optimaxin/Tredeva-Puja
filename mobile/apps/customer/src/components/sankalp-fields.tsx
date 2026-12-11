import { Ionicons } from "@expo/vector-icons";
import { Pressable, View } from "react-native";
import { Body, Button, Field, H2 } from "./ui";
import { useT } from "../hooks/use-customer";
import { space, useDesign } from "../lib/design";
import { MAX_SANKALP_NAME_LENGTH, MAX_SANKALP_NAMES } from "../lib/temple-logic";

/** Sankalp names: whom the offering or puja is made in the name of. Optional; blank rows are dropped when sending. */
export function SankalpFields({ names, onChange }: { names: string[]; onChange: (next: string[]) => void }) {
  const { t } = useT();
  const { c } = useDesign();
  const rows = names.length > 0 ? names : [""];
  return (
    <View style={{ gap: space.md }}>
      <H2>{t("temples.sankalp.title")}</H2>
      <Body small muted>{t("temples.sankalp.hint")}</Body>
      {rows.map((name, i) => (
        <View key={i} style={{ flexDirection: "row", alignItems: "flex-end", gap: space.sm }}>
          <View style={{ flex: 1 }}>
            <Field label={t("temples.sankalp.nameN", { n: i + 1 })} value={name} maxLength={MAX_SANKALP_NAME_LENGTH} autoComplete="off" onChangeText={(v) => onChange(rows.map((r, j) => (j === i ? v : r)))} />
          </View>
          {rows.length > 1 ? (
            <Pressable accessibilityRole="button" accessibilityLabel={t("temples.sankalp.removeN", { n: i + 1 })} onPress={() => onChange(rows.filter((_, j) => j !== i))} style={{ width: 48, height: 48, alignItems: "center", justifyContent: "center" }}>
              <Ionicons name="trash-outline" size={22} color={c.error} />
            </Pressable>
          ) : null}
        </View>
      ))}
      {rows.length < MAX_SANKALP_NAMES ? <Button variant="secondary" title={t("temples.sankalp.add")} onPress={() => onChange([...rows, ""])} /> : null}
    </View>
  );
}
