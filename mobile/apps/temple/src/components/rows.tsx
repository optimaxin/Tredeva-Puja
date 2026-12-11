import type { ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { spacing } from "@tredeva/shared";
import { useTheme } from "@tredeva/app-kit";
import { formatMoney } from "../lib/money";
import type { PortalChadawaRow } from "../lib/types";
import { pickName, useT } from "../strings";
import { DateTime, StatusBadge } from "./portal";
import { Card, Row } from "./ui";

/** One received offering (list row and detail). Never phone, email, address or payment details (decision 4). */
export function ChadawaCard({ row, onPress }: { row: PortalChadawaRow; onPress?: () => void }) {
  const { tp, locale } = useT();
  const theme = useTheme();
  const body = (
    <Card>
      <Text style={{ color: theme.text, fontSize: 17, fontWeight: "700", marginBottom: spacing.xs }}>{row.reference}</Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
        <StatusBadge group="chadawaStatus" value={row.status} />
        <StatusBadge group="transferStatus" value={row.transferStatus} />
      </View>
      <Text style={{ color: theme.text, fontSize: 16, marginBottom: spacing.sm }}>{`${pickName(row.offeringName, row.offeringNameHi, locale)} · ${formatMoney(row.offeringPaise)}`}</Text>
      <Row label={tp("chadawa.devotee")} value={row.devoteeName} />
      <Row label={tp("chadawa.sankalp")} value={row.sankalpNames} />
      <Row label={tp("chadawa.when")} value={<Text style={{ color: theme.text, fontSize: 16 }}><DateTime iso={row.paidAt ?? row.createdAt} /></Text>} />
      {row.refundedPaise > 0 ? <Row label={tp("chadawa.refunded")} value={formatMoney(row.refundedPaise)} /> : null}
    </Card>
  );
  return onPress ? <PressableCard onPress={onPress}>{body}</PressableCard> : body;
}

function PressableCard({ onPress, children }: { onPress: () => void; children: ReactNode }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress}>
      {children}
    </Pressable>
  );
}
