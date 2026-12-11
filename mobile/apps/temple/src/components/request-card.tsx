import { type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { spacing } from "@tredeva/shared";
import { useTheme } from "@tredeva/app-kit";
import { formatMoney } from "../lib/money";
import { payloadRows, type PayloadRow } from "../lib/payload";
import type { PortalRequest } from "../lib/types";
import { useT } from "../strings";
import { DateTime, StatusBadge } from "./portal";
import { Body, Card, Row } from "./ui";

/** The payload as labelled rows (never raw JSON). Unknown keys still show, as plain text. */
export function PayloadList({ payload }: { payload: Record<string, unknown> }) {
  const { t, tp } = useT();
  const rows = payloadRows(payload);
  if (rows.length === 0) return <Body muted>{tp("payload.none")}</Body>;
  const label = (key: string) => {
    const k = `templePortal.payload.${key}`;
    const m = t(k);
    return m === k ? key : m;
  };
  const text = (row: PayloadRow): string => {
    const v = row.value;
    switch (v.type) {
      case "money":
        return formatMoney(v.paise);
      case "number":
        return String(v.value);
      case "custom":
        return tp("payload.customAmount");
      case "modes":
        return v.modes
          .map((m) => {
            const k = `templePortal.requestForm.mode.${m}`;
            const s = t(k);
            return s === k ? m : s;
          })
          .join(", ");
      default:
        return v.text;
    }
  };
  return (
    <View>
      {rows.map((r) => (
        <Row key={r.key} label={label(r.key)} value={text(r)} />
      ))}
    </View>
  );
}

/** One change request: kind, target, status, the reason, what is being asked, and the decision. */
export function RequestSummary({ request, onPress, actions }: { request: PortalRequest; onPress?: () => void; actions?: ReactNode }) {
  const { tp } = useT();
  const theme = useTheme();
  const body = (
    <Card>
      <Text style={{ color: theme.text, fontSize: 17, fontWeight: "700" }}>{tp(`requestKind.${request.kind}`)}</Text>
      {request.targetLabel ? <Text style={{ color: theme.textMuted, fontSize: 14 }}>{request.targetLabel}</Text> : null}
      <View style={{ flexDirection: "row", flexWrap: "wrap", marginVertical: spacing.xs }}>
        <StatusBadge group="requestStatus" value={request.status} />
      </View>
      <Text style={{ color: theme.textMuted, fontSize: 13, marginBottom: spacing.sm }}>
        {`${tp("requests.filedOn")} `}
        <DateTime iso={request.createdAt} />
        {request.requestedByName ? ` · ${request.requestedByName}` : ""}
      </Text>
      <Text style={{ color: theme.textMuted, fontSize: 13 }}>{tp("requests.asked")}</Text>
      <PayloadList payload={request.payload} />
      <Row label={tp("requests.reason")} value={request.reason} />
      {request.status === "pending" ? <Body muted>{tp("requests.pendingExplain")}</Body> : null}
      {request.decidedAt ? (
        <View>
          <Text style={{ color: theme.textMuted, fontSize: 13 }}>
            {`${tp("requests.decidedOn")} `}
            <DateTime iso={request.decidedAt} />
          </Text>
          {request.decisionNote ? <Body>{request.decisionNote}</Body> : null}
        </View>
      ) : null}
      {actions}
    </Card>
  );
  return onPress ? (
    <Pressable accessibilityRole="button" onPress={onPress}>
      {body}
    </Pressable>
  ) : (
    body
  );
}
