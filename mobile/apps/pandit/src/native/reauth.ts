import { EmailAuthProvider, reauthenticateWithCredential } from "@firebase/auth";
import { appConfig, getFirebaseAuth } from "@tredeva/app-kit";

/** Confirms the signed-in pandit's current password (Firebase demands a recent sign-in before a password change). */
export async function reauthenticate(currentPassword: string): Promise<void> {
  const auth = appConfig.firebase ? getFirebaseAuth(appConfig.firebase) : null;
  const user = auth?.currentUser;
  if (!user?.email) throw Object.assign(new Error("Not signed in"), { code: "auth/user-not-found" });
  await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, currentPassword));
}
