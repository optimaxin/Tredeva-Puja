import type { ReactNode } from "react";
import { View } from "react-native";
import { canWithdraw } from "../lib/requests";
import type { PortalRequest } from "../lib/types";
import { usePortal } from "../state/portal";
import { useAction } from "../state/use-load";
import { useT } from "../strings";
import { PortalScreen } from "./portal";
import { Banner, BigButton, Body, H1 } from "./ui";

/** Withdraw button (pending requests of this temple; manager+: an owner any, a manager their own). */
export function WithdrawButton({ request, onDone }: { request: PortalRequest; onDone: () => void }) {
  const { tp, err } = useT();
  const { api, caps, me } = usePortal();
  const { busy, error, run } = useAction(err);
  if (request.status !== "pending" || !caps.canWriteNow) return null;
  if (!canWithdraw(me.user.portalRole, me.user.displayName, request.requestedByName)) return null;
  return (
    <View>
      <BigButton variant="secondary" compact label={busy ? tp("requests.withdrawing") : tp("requests.withdraw")} busy={busy} onPress={() => void run(() => api.requests.withdraw(request.id)).then((r) => r.ok && onDone())} />
      {error ? <Banner tone="error">{error}</Banner> : null}
    </View>
  );
}

/** Requests are for managers and owners (the API refuses a viewer): a viewer gets the reason, not an error. */
export function RequestsGate({ children }: { children: ReactNode }) {
  const { tp } = useT();
  const { caps } = usePortal();
  if (caps.canDecide) return <>{children}</>;
  return (
    <PortalScreen>
      <H1>{tp("requests.title")}</H1>
      <Body muted>{tp("requests.viewerNote")}</Body>
    </PortalScreen>
  );
}

