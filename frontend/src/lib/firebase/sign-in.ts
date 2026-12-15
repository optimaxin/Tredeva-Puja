/**
 * Thin, mockable wrappers over the Firebase Auth sign-in methods. Everything is imported
 * lazily so the Firebase SDK stays out of pages that never sign in, and so tests can replace
 * this one module instead of the SDK. Each function rejects with a Firebase error (see
 * ./auth-errors) and throws a plain Error("auth-unavailable") when auth is not configured.
 */
import type { Auth, ConfirmationResult, RecaptchaVerifier } from "firebase/auth";
import { NOT_SIGNED_IN, PhoneOwnedError } from "./auth-errors";
import { getFirebaseAuth } from "./client";
import { getAuthEmulatorUrl, getFirebaseConfig } from "./config";

const EMAIL_STORAGE_KEY = "tredeva.emailForSignIn";

async function requireAuth(): Promise<Auth> {
  const auth = await getFirebaseAuth();
  if (!auth) throw new Error("auth-unavailable");
  return auth;
}

/** Apple sign-in is shown only when NEXT_PUBLIC_AUTH_APPLE=1 (Apple developer setup is optional). */
export function isAppleSignInEnabled(
  value: string | undefined = process.env.NEXT_PUBLIC_AUTH_APPLE,
): boolean {
  return value?.trim() === "1";
}

export interface PhoneChallenge {
  /**
   * Confirms the SMS code. For startPhoneSignIn it resolves once the user is signed in to
   * Firebase; for startPhoneLink once the phone is linked and the ID token was refreshed.
   */
  confirm: (code: string) => Promise<void>;
  /** Releases the reCAPTCHA widget. Call before starting a new challenge and on unmount. */
  dispose: () => void;
}

/**
 * Renders an invisible reCAPTCHA in a fresh child of `container` (so resend works), runs
 * `send` with it and returns the confirmation plus the dispose function. Disposes on failure.
 */
async function sendPhoneCode(
  auth: Auth,
  container: HTMLElement,
  languageCode: string | undefined,
  send: (verifier: RecaptchaVerifier) => Promise<ConfirmationResult>,
): Promise<{ confirmation: ConfirmationResult; dispose: () => void }> {
  const { RecaptchaVerifier } = await import("firebase/auth");
  if (languageCode) auth.languageCode = languageCode;

  container.replaceChildren();
  const host = document.createElement("div");
  container.appendChild(host);

  let verifier: RecaptchaVerifier | null = new RecaptchaVerifier(auth, host, {
    size: "invisible",
  });
  const dispose = () => {
    try {
      verifier?.clear();
    } catch {
      // The widget may already be gone.
    }
    verifier = null;
  };

  try {
    return { confirmation: await send(verifier), dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}

/**
 * Sends an SMS code to an E.164 number using an invisible reCAPTCHA rendered inside
 * `container`. A fresh child element is created for every call so resend works.
 */
export async function startPhoneSignIn(
  e164: string,
  container: HTMLElement,
  languageCode?: string,
): Promise<PhoneChallenge> {
  const auth = await requireAuth();
  const { signInWithPhoneNumber } = await import("firebase/auth");
  const { confirmation, dispose } = await sendPhoneCode(
    auth,
    container,
    languageCode,
    (verifier) => signInWithPhoneNumber(auth, e164, verifier),
  );
  return {
    confirm: async (code) => {
      await confirmation.confirm(code);
    },
    dispose,
  };
}

/**
 * Like startPhoneSignIn, but links the phone number to the account that is already signed in
 * (Google, email link, ...) instead of signing in with it. Throws Error(NOT_SIGNED_IN) when
 * nobody is signed in. `confirm(code)` completes the link and then force-refreshes the ID
 * token so the next API call carries the `phone_number` claim. A failed refresh is swallowed
 * on purpose: the link already succeeded and rejecting would make the user retry a used code;
 * the session's verifyPhone force-refreshes again if the API reports PHONE_TOKEN_MISSING.
 * Linking rejects with auth/credential-already-in-use when the number belongs to another account.
 */
export async function startPhoneLink(
  e164: string,
  container: HTMLElement,
  languageCode?: string,
): Promise<PhoneChallenge> {
  const auth = await requireAuth();
  const user = auth.currentUser;
  if (!user) throw new Error(NOT_SIGNED_IN);
  const { linkWithPhoneNumber } = await import("firebase/auth");
  const { confirmation, dispose } = await sendPhoneCode(
    auth,
    container,
    languageCode,
    (verifier) => linkWithPhoneNumber(user, e164, verifier),
  );
  return {
    confirm: async (code) => {
      try {
        await confirmation.confirm(code);
      } catch (error) {
        const ownerIdToken = await signInToPhoneOwner(error);
        if (ownerIdToken) throw new PhoneOwnedError(ownerIdToken);
        throw error;
      }
      try {
        await user.getIdToken(true);
      } catch {
        // See above.
      }
    },
    dispose,
  };
}

/**
 * When linking failed because the number is on another account, Firebase attaches the verified
 * phone credential to the error. Sign in with it on a throw-away second Firebase app (so the
 * current session is untouched) and return that account's ID token. Null when this is a
 * different error or anything goes wrong: the caller then shows the plain "number in use" error.
 */
async function signInToPhoneOwner(error: unknown): Promise<string | null> {
  const code =
    error && typeof error === "object" && "code" in error
      ? String((error as { code: unknown }).code)
      : "";
  if (
    code !== "auth/credential-already-in-use" &&
    code !== "auth/account-exists-with-different-credential"
  ) {
    return null;
  }
  const configured = getFirebaseConfig();
  if (!configured.configured) return null;
  const [{ deleteApp, initializeApp }, authSdk] = await Promise.all([
    import("firebase/app"),
    import("firebase/auth"),
  ]);
  const credential = authSdk.PhoneAuthProvider.credentialFromError(
    error as Parameters<typeof authSdk.PhoneAuthProvider.credentialFromError>[0],
  );
  if (!credential) {
    console.warn("[tredeva] phone merge: no credential on the error", code);
    return null;
  }
  const app = initializeApp(configured.config, `phone-owner-${Date.now()}`);
  try {
    const second = authSdk.getAuth(app);
    const emulatorUrl = getAuthEmulatorUrl();
    if (emulatorUrl) authSdk.connectAuthEmulator(second, emulatorUrl);
    const result = await authSdk.signInWithCredential(second, credential);
    return await result.user.getIdToken();
  } catch (signInError) {
    console.warn(
      "[tredeva] phone merge: could not sign in to the number's owner",
      signInError,
    );
    return null;
  } finally {
    await deleteApp(app).catch(() => undefined);
  }
}

/** Signs in with a custom token minted by the API (the survivor of an account merge). */
export async function signInWithCustomTokenValue(customToken: string): Promise<void> {
  const auth = await requireAuth();
  const { signInWithCustomToken } = await import("firebase/auth");
  await signInWithCustomToken(auth, customToken);
  await auth.currentUser?.getIdToken(true);
}

export async function signInWithGoogle(): Promise<void> {
  const auth = await requireAuth();
  const { GoogleAuthProvider, signInWithPopup } = await import("firebase/auth");
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  await signInWithPopup(auth, provider);
}

export async function signInWithApple(): Promise<void> {
  const auth = await requireAuth();
  const { OAuthProvider, signInWithPopup } = await import("firebase/auth");
  const provider = new OAuthProvider("apple.com");
  provider.addScope("email");
  provider.addScope("name");
  await signInWithPopup(auth, provider);
}

/** Emails a sign-in link that returns to `continueUrl` (must be on an authorised domain). */
export async function sendEmailSignInLink(
  email: string,
  continueUrl: string,
): Promise<void> {
  const auth = await requireAuth();
  const { sendSignInLinkToEmail } = await import("firebase/auth");
  await sendSignInLinkToEmail(auth, email, { url: continueUrl, handleCodeInApp: true });
  try {
    window.localStorage.setItem(EMAIL_STORAGE_KEY, email);
  } catch {
    // Private mode: the user will be asked to retype the email on the same device.
  }
}

/** True when `url` is a Firebase email sign-in link. Safe when auth is disabled. */
export async function isEmailSignInLink(url: string): Promise<boolean> {
  const auth = await getFirebaseAuth();
  if (!auth) return false;
  const { isSignInWithEmailLink } = await import("firebase/auth");
  return isSignInWithEmailLink(auth, url);
}

export function getStoredSignInEmail(): string | null {
  try {
    return window.localStorage.getItem(EMAIL_STORAGE_KEY);
  } catch {
    return null;
  }
}

export async function completeEmailSignIn(email: string, url: string): Promise<void> {
  const auth = await requireAuth();
  const { signInWithEmailLink } = await import("firebase/auth");
  await signInWithEmailLink(auth, email, url);
  try {
    window.localStorage.removeItem(EMAIL_STORAGE_KEY);
  } catch {
    // ignore
  }
}

/**
 * Email + password sign-in, for accounts an admin created (pandits get a login and a temporary
 * password from us). There is no public sign-up: the account must already exist.
 */
export async function signInWithEmailPassword(
  email: string,
  password: string,
): Promise<void> {
  const auth = await requireAuth();
  const { signInWithEmailAndPassword } = await import("firebase/auth");
  await signInWithEmailAndPassword(auth, email, password);
}

/**
 * Changes the signed-in user's password: re-authenticates with the current one first (the
 * temporary password), then sets the new one. Rejects with Firebase errors; `NOT_SIGNED_IN`
 * when nobody is signed in.
 */
export async function changePassword(
  currentPassword: string,
  newPassword: string,
): Promise<void> {
  const auth = await requireAuth();
  const user = auth.currentUser;
  if (!user || !user.email) throw new Error(NOT_SIGNED_IN);
  const { EmailAuthProvider, reauthenticateWithCredential, updatePassword } =
    await import("firebase/auth");
  await reauthenticateWithCredential(
    user,
    EmailAuthProvider.credential(user.email, currentPassword),
  );
  await updatePassword(user, newPassword);
  // The password change revokes older tokens: pick up a fresh one for the API.
  try {
    await user.getIdToken(true);
  } catch {
    // The next API call refreshes it.
  }
}
