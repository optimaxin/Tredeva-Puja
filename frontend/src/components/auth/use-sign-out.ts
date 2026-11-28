"use client";

import { useCallback } from "react";
import { useRouter } from "@/i18n/navigation";
import { notificationsApi } from "@/lib/api/notifications";
import { unregisterPush } from "@/lib/push/register";
import { useSession } from "@/lib/session";

/** Signs out, then goes to the home page (instead of letting a gated page bounce to /sign-in). */
export function useSignOut(): () => Promise<void> {
  const router = useRouter();
  const { signOut } = useSession();
  return useCallback(async () => {
    // Stop pushes to this browser while the token can still authorise the call (best effort).
    await unregisterPush(notificationsApi);
    await signOut();
    router.replace("/");
  }, [signOut, router]);
}
