import { useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { View } from "react-native";
import { EmptyState, LoadBoundary, LoadMore, PortalScreen, WriteNotice } from "../../components/portal";
import { RequestSheet } from "../../components/request-sheet";
import { RequestSummary } from "../../components/request-card";
import { Banner, BigButton, Body, ChoiceField, H1 } from "../../components/ui";
import { MAX_PENDING_REQUESTS } from "../../lib/requests";
import { RequestsGate, WithdrawButton } from "../../components/request-parts";
import { REQUEST_STATUSES, type PortalRequest, type RequestStatus } from "../../lib/types";
import { usePortal } from "../../state/portal";
import { usePaged } from "../../state/use-load";
import { useT } from "../../strings";

export default function Requests() {
  return (
    <RequestsGate>
      <RequestsList />
    </RequestsGate>
  );
}

function RequestsList() {
  const { tp } = useT();
  const router = useRouter();
  const { api, caps } = usePortal();
  const [status, setStatus] = useState<RequestStatus | "">("");
  const [filing, setFiling] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const fetchPage = useCallback((cursor: string | null) => api.requests.list({ status, cursor }), [api, status]);
  const list = usePaged(fetchPage);
  const pending = list.items.filter((r) => r.status === "pending").length;
  return (
    <PortalScreen>
      <H1>{tp("requests.title")}</H1>
      <Body muted>{tp("requests.lead")}</Body>
      <View style={{ height: 12 }} />
      <WriteNotice />
      {notice ? <Banner tone="ok">{notice}</Banner> : null}
      {caps.canDecide ? <BigButton label={tp("requests.newProfile")} disabled={!caps.canWriteNow} onPress={() => setFiling(true)} /> : null}
      <Body muted>{`${tp("requests.limits", { max: MAX_PENDING_REQUESTS })}${status === "" && pending > 0 ? ` ${tp("requests.pendingCount", { count: pending })}` : ""}`}</Body>
      <ChoiceField label={tp("requests.statusFilter")} value={status} onChange={setStatus} options={[{ value: "", label: tp("requests.allStatuses") }, ...REQUEST_STATUSES.map((s) => ({ value: s, label: tp(`requests.status.${s}`) }))]} />
      <LoadBoundary state={list.loading ? { status: "loading" } : list.error ? { status: "error", error: list.error } : { status: "ready", data: list.items }} onRetry={list.reload}>
        {(items) =>
          items.length === 0 ? (
            <EmptyState>{tp("requests.empty")}</EmptyState>
          ) : (
            <View>
              {items.map((r) => (
                <RequestSummary
                  key={r.id}
                  request={r}
                  onPress={() => router.push(`/requests/${r.id}` as never)}
                  actions={
                    <WithdrawButton
                      request={r}
                      onDone={() => {
                        setNotice(tp("requests.withdrawn"));
                        void list.refresh();
                      }}
                    />
                  }
                />
              ))}
            </View>
          )
        }
      </LoadBoundary>
      <LoadMore hasMore={list.hasMore} busy={list.moreBusy} error={list.moreError} onPress={() => void list.loadMore()} />
      <RequestSheet
        visible={filing}
        kind="profile_change"
        onClose={() => setFiling(false)}
        onFiled={() => {
          setNotice(tp("requests.filed"));
          void list.refresh();
        }}
      />
    </PortalScreen>
  );
}
