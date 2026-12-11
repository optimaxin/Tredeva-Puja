import { useLocalSearchParams } from "expo-router";
import { useCallback } from "react";
import { LoadBoundary, PortalScreen } from "../../components/portal";
import { ChadawaCard } from "../../components/rows";
import { Body } from "../../components/ui";
import { usePortal } from "../../state/portal";
import { useLoad } from "../../state/use-load";
import { useT } from "../../strings";

/** One offering received. The receipt PDF itself is a website download (the app shows the receipt number). */
export default function ChadawaDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { tp, tl } = useT();
  const { api, caps } = usePortal();
  const load = useCallback(() => api.chadawa.get(String(id)), [api, id]);
  const { state, reload } = useLoad(load);
  return (
    <PortalScreen>
      <LoadBoundary state={state} onRetry={reload}>
        {(row) => (
          <>
            <ChadawaCard row={row} />
            {row.receiptNumber ? <Body muted>{tp("chadawa.receiptNumber", { number: row.receiptNumber })}</Body> : null}
            {caps.canExport && row.receiptNumber ? <Body muted>{tl("receiptNote")}</Body> : null}
            <Body muted>{tp("chadawa.privacy")}</Body>
          </>
        )}
      </LoadBoundary>
    </PortalScreen>
  );
}
