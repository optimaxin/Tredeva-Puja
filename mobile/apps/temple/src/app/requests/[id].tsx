import { useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { LoadBoundary, PortalScreen } from "../../components/portal";
import { RequestSummary } from "../../components/request-card";
import { Banner } from "../../components/ui";
import { usePortal } from "../../state/portal";
import { useLoad } from "../../state/use-load";
import { useT } from "../../strings";
import { RequestsGate, WithdrawButton } from "../../components/request-parts";

export default function RequestDetail() {
  return (
    <RequestsGate>
      <Detail />
    </RequestsGate>
  );
}

function Detail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { tp } = useT();
  const { api } = usePortal();
  const [notice, setNotice] = useState<string | null>(null);
  const load = useCallback(() => api.requests.get(String(id)), [api, id]);
  const { state, reload, refresh } = useLoad(load);
  return (
    <PortalScreen>
      {notice ? <Banner tone="ok">{notice}</Banner> : null}
      <LoadBoundary state={state} onRetry={reload}>
        {(request) => (
          <RequestSummary
            request={request}
            actions={
              <WithdrawButton
                request={request}
                onDone={() => {
                  setNotice(tp("requests.withdrawn"));
                  void refresh();
                }}
              />
            }
          />
        )}
      </LoadBoundary>
    </PortalScreen>
  );
}
