import { updatePassword } from "@firebase/auth";
import { useCallback } from "react";
import type { Me } from "@tredeva/shared";
import { useAuth } from "./auth";
import { appConfig } from "./providers";
import { getFirebaseAuth } from "./firebase";

/**
 * Replaces a temporary (admin-issued) password: Firebase updatePassword, then POST /me/password-changed to clear the
 * server flag. Firebase may demand a recent sign-in (auth/requires-recent-login); the caller shows "sign in again".
 */
export function useChangePassword() {
  const { send, applyMe } = useAuth();
  return useCallback(
    async (newPassword: string): Promise<Me> => {
      const auth = appConfig.firebase ? getFirebaseAuth(appConfig.firebase) : null;
      if (!auth?.currentUser) throw new Error("Not signed in");
      await updatePassword(auth.currentUser, newPassword);
      const me = await send<Me>("POST", "/me/password-changed");
      applyMe(me);
      return me;
    },
    [send, applyMe],
  );
}
