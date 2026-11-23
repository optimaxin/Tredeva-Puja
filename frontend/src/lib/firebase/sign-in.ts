/**
 * Thin, mockable wrappers over the Firebase Auth sign-in methods. Everything is imported
 * lazily so the Firebase SDK stays out of pages that never sign in, and so tests can replace
 * this one module instead of the SDK. Each function rejects with a Firebase error (see
 * ./auth-errors) and throws a plain Error("auth-unavailable") when auth is not configured.
 */
import type { Auth, ConfirmationResult, RecaptchaVerifier } from "firebase/auth";
import { getFirebaseAuth } from "./client";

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
  /** Confirms the SMS code. Resolves once the user is signed in to Firebase. */
  confirm: (code: string) => Promise<void>;
  /** Releases the reCAPTCHA widget. Call before starting a new challenge and on unmount. */
  dispose: () => void;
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
  const { RecaptchaVerifier, signInWithPhoneNumber } = await import("firebase/auth");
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

  let confirmation: ConfirmationResult;
  try {
    confirmation = await signInWithPhoneNumber(auth, e164, verifier);
  } catch (error) {
    dispose();
    throw error;
  }
  return {
    confirm: async (code) => {
      await confirmation.confirm(code);
    },
    dispose,
  };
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
