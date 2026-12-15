"use client";

import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import {
  ErrorNotice,
  ListSkeleton,
  useIdentityErrorMessage,
} from "@/components/account/feedback";
import { Button } from "@/components/ui/button";
import type { PagedState } from "./use-paged-list";

/**
 * The loading / error / empty / list / "show more" frame every paginated list shares. Copy is the
 * common `phase9` strings so each screen only supplies its empty message.
 */
export function ListFrame<T>({
  state,
  retry,
  more,
  moreBusy,
  moreError,
  empty,
  render,
}: {
  state: PagedState<T>;
  retry: () => void;
  more: () => void | Promise<void>;
  moreBusy: boolean;
  moreError?: unknown;
  empty: string;
  render: (items: T[]) => ReactNode;
}) {
  const t = useTranslations("phase9");
  const describe = useIdentityErrorMessage();
  if (state.status === "loading") return <ListSkeleton rows={3} label={t("loading")} />;
  if (state.status === "error")
    return (
      <ErrorNotice onRetry={retry} retryLabel={t("retry")}>
        {t("loadError")} {describe(state.error)}
      </ErrorNotice>
    );
  if (state.items.length === 0)
    return <p className="type-body text-ctx-muted">{empty}</p>;
  return (
    <div className="flex flex-col gap-4">
      {render(state.items)}
      {moreError ? <ErrorNotice>{describe(moreError)}</ErrorNotice> : null}
      {state.nextCursor ? (
        <Button
          variant="secondary-light"
          className="self-center"
          onClick={() => void more()}
          loading={moreBusy}
          loadingLabel={t("loading")}
        >
          {t("loadMore")}
        </Button>
      ) : null}
    </div>
  );
}
