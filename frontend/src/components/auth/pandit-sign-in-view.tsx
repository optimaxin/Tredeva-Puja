"use client";

import { useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Particles } from "@/components/art";
import { Card } from "@/components/ui/card";
import { Section } from "@/components/ui/section";
import { Skeleton } from "@/components/ui/skeleton";
import { Link, useRouter } from "@/i18n/navigation";
import { safeNextPath } from "@/lib/auth/safe-redirect";
import { useAuth } from "@/lib/firebase";
import { signInWithEmailPassword } from "@/lib/firebase/sign-in";
import { useSession } from "@/lib/session";
import { EmailPasswordForm } from "./email-password-sign-in";
import { SignInUnavailable } from "./sign-in-view";

/** Where a pandit lands after logging in (the portal gate then handles a temporary password). */
export const AFTER_PANDIT_SIGN_IN = "/pandit";

function Frame({ children }: { children: ReactNode }) {
  return (
    <Section
      variant="dark"
      gradient
      pattern="mandala"
      patternPosition="center"
      glow="bottom-left"
      size="hero"
      background={<Particles count={15} seed={5} />}
      innerClassName="flex flex-col items-center"
    >
      {children}
    </Section>
  );
}

/**
 * Pandit login: email + password only, for the login an administrator created. There is no
 * sign-up and no other method on this page. After Firebase accepts the password, POST
 * /auth/session must also accept it (an email with no account here gets 403
 * PASSWORD_SIGNUP_DISABLED); on any failure the Firebase user is signed out again so no
 * half-session is left behind.
 */
export function PanditSignInView() {
  const t = useTranslations("auth.panditSignIn");
  const router = useRouter();
  const params = useSearchParams();
  const next = safeNextPath(params.get("next"), AFTER_PANDIT_SIGN_IN);
  const { enabled, loading: authLoading, signOut: firebaseSignOut } = useAuth();
  const session = useSession();
  const { establishSession } = session;

  const inProgress = useRef(false);
  // Mirrors `inProgress` for rendering (refs must not be read during render).
  const [signingIn, setSigningIn] = useState(false);
  const redirected = useRef(false);

  const leave = useCallback(() => {
    if (redirected.current) return;
    redirected.current = true;
    router.replace(next);
  }, [router, next]);

  // Already signed in when the page opened (not through the form below): go straight on.
  const alreadySignedIn = session.status === "authenticated";
  useEffect(() => {
    if (alreadySignedIn && !inProgress.current) leave();
  }, [alreadySignedIn, leave]);

  async function signIn(email: string, password: string): Promise<void> {
    inProgress.current = true;
    setSigningIn(true);
    try {
      await signInWithEmailPassword(email, password);
    } catch (error) {
      inProgress.current = false;
      setSigningIn(false);
      throw error;
    }
    try {
      await establishSession();
    } catch (error) {
      // No half-session: the password was right but this email has no account here (or the
      // API failed), so leave Firebase signed out and show the reason.
      inProgress.current = false;
      setSigningIn(false);
      await firebaseSignOut().catch(() => undefined);
      throw error;
    }
    leave();
  }

  if (!enabled) return <SignInUnavailable />;

  if (authLoading || (session.status === "loading" && !signingIn)) {
    return (
      <Frame>
        <div aria-busy="true" className="w-full max-w-md">
          <p role="status" className="sr-only">
            {t("loading")}
          </p>
          <Skeleton tone="dark" className="h-80 w-full" />
        </div>
      </Frame>
    );
  }

  return (
    <Frame>
      <div className="enter flex w-full max-w-md flex-col gap-8">
        <header className="text-center">
          <h1 className="type-h1 text-ctx-heading">{t("title")}</h1>
          <p className="mt-4 type-body text-ctx-body">{t("lead")}</p>
        </header>

        <Card variant="dark" className="flex flex-col gap-6">
          <EmailPasswordForm onSubmit={signIn} />
        </Card>

        <p className="text-center type-body-sm text-ctx-muted">
          {t("notPandit")}{" "}
          <Link href="/become-a-pandit" className="underline underline-offset-4">
            {t("apply")}
          </Link>
          {" · "}
          <Link href="/sign-in" className="underline underline-offset-4">
            {t("customer")}
          </Link>
        </p>
      </div>
    </Frame>
  );
}
