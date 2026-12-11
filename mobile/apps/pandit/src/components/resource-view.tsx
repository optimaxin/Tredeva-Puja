import type { ReactNode } from "react";
import type { ResourceState } from "../hooks/use-resource";
import { useCat } from "../hooks/use-cat";
import { useStrings } from "../strings";
import { Banner, BigButton, Loading } from "./ui";

/** Loading / error-with-retry / content, for screens that load one resource. */
export function ResourceView<T>({ state, reload, children }: { state: ResourceState<T>; reload: () => void; children: (data: T) => ReactNode }) {
  const { err } = useCat();
  const { t } = useStrings();
  if (state.status === "loading") return <Loading label={t("loading")} />;
  if (state.status === "error") {
    return (
      <>
        <Banner tone="error">{err(state.error)}</Banner>
        <BigButton label={t("retry")} onPress={reload} />
      </>
    );
  }
  return <>{children(state.data)}</>;
}
