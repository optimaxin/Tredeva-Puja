"use client";

import { useCallback } from "react";
import { useRouter } from "@/i18n/navigation";
import { useSession } from "@/lib/session";

/** Signs out, then goes to the home page (instead of letting a gated page bounce to /sign-in). */
export function useSignOut(): () => Promise<void> {
  const router = useRouter();
  const { signOut } = useSession();
  return useCallback(async () => {
    await signOut();
    router.replace("/");
  }, [signOut, router]);
}
