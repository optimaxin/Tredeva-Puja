"use client";

import { useCallback, useEffect, useState } from "react";
import { notificationsApi, type NotificationsApi } from "@/lib/api/notifications";
import { enablePush, pushState, type PushState } from "@/lib/push/register";

/** Browser push state for the opt-in card. `unsupported`/`unconfigured` mean: show nothing. */
export function usePush(
  api: Pick<NotificationsApi, "registerPushToken"> = notificationsApi,
) {
  const [state, setState] = useState<PushState>("unsupported");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    // Read after mount: the server render cannot know the browser's permission.
    const id = setTimeout(() => setState(pushState()), 0);
    return () => clearTimeout(id);
  }, []);

  const enable = useCallback(async () => {
    setBusy(true);
    try {
      setState(await enablePush(api));
    } finally {
      setBusy(false);
    }
  }, [api]);

  return { state, busy, enable };
}
