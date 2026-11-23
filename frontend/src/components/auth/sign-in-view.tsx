"use client";

import { useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ErrorNotice, useIdentityErrorMessage } from "@/components/account/feedback";
import { Particles } from "@/components/art";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Divider } from "@/components/ui/divider";
import { Section } from "@/components/ui/section";
import { Skeleton } from "@/components/ui/skeleton";
import { Link, useRouter } from "@/i18n/navigation";
import { safeNextPath } from "@/lib/auth/safe-redirect";
import { useAuth } from "@/lib/firebase";
import { isUserCancellation, mapAuthError } from "@/lib/firebase/auth-errors";
import {
  completeEmailSignIn,
  getStoredSignInEmail,
  isAppleSignInEnabled,
  isEmailSignInLink,
  signInWithApple,
  signInWithGoogle,
} from "@/lib/firebase/sign-in";
import { useSession } from "@/lib/session";
import { EmailLinkSignIn } from "./email-link-sign-in";
import { EmailPasswordSignIn } from "./email-password-sign-in";
import { PhoneSignIn } from "./phone-sign-in";

function PageFrame({ children }: { children: ReactNode }) {
  return (
    <Section
      variant="dark"
      gradient
      pattern="mandala"
      patternPosition="center"
      glow="bottom-left"
      size="hero"
      background={<Particles count={15} seed={3} />}
      innerClassName="flex flex-col items-center"
    >
      {children}
    </Section>
  );
}

/** Shown when Firebase is not configured (local dev without env vars, some previews). */
export function SignInUnavailable() {
  const t = useTranslations("auth.signInPage.unavailable");
  return (
    <PageFrame>
      <div
        data-testid="sign-in-unavailable"
        className="enter flex max-w-2xl flex-col items-center gap-6 text-center"
      >
        <Badge variant="gold">{t("badge")}</Badge>
        <h1 className="type-h1 text-ctx-heading">{t("title")}</h1>
        <p className="type-lead text-ctx-body">{t("body")}</p>
        <Divider variant="lotus" className="my-2 w-64" />
        <Button asChild variant="secondary" size="lg">
          <Link href="/">{t("home")}</Link>
        </Button>
      </div>
    </PageFrame>
  );
}

/**
 * The sign-in page body. Every method ends in the same place: Firebase signs the user in, then
 * POST /auth/session sets up the account, then we redirect to the (validated) `next` path.
 */
export function SignInView() {
  const t = useTranslations("auth");
  const describe = useIdentityErrorMessage();
  const router = useRouter();
  const params = useSearchParams();
  const next = safeNextPath(params.get("next"));
  const { enabled, loading: authLoading, user, signOut: firebaseSignOut } = useAuth();
  const session = useSession();

  const [finishing, setFinishing] = useState(false);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [socialError, setSocialError] = useState<string | null>(null);
  const [socialBusy, setSocialBusy] = useState<"google" | "apple" | null>(null);
  const [needsEmail, setNeedsEmail] = useState(false);
  // True once a sign-in attempt on this page completes the Firebase step.
  const inProgress = useRef(false);
  const [signInStarted, setSignInStarted] = useState(false);
  const redirected = useRef(false);
  const linkHandled = useRef(false);
  const { establishSession } = session;

  const leave = useCallback(() => {
    if (redirected.current) return;
    redirected.current = true;
    router.replace(next);
  }, [router, next]);

  /** Sets up the account via POST /auth/session, then redirects. Never throws. */
  const finish = useCallback(async () => {
    setFinishing(true);
    setSessionError(null);
    try {
      await establishSession();
      leave();
    } catch (error) {
      setSessionError(describe(error));
      setFinishing(false);
    }
  }, [establishSession, leave, describe]);

  /** Runs the step that signs the user in to Firebase, then finishes. Rethrows Firebase errors. */
  const runSignIn = useCallback(
    async (complete: () => Promise<void>) => {
      inProgress.current = true;
      setSignInStarted(true);
      try {
        await complete();
      } catch (error) {
        inProgress.current = false;
        setSignInStarted(false);
        throw error;
      }
      await finish();
    },
    [finish],
  );

  // Already signed in when the page opened (not through a flow on this page): go straight on.
  const alreadySignedIn = session.status === "authenticated";
  useEffect(() => {
    if (alreadySignedIn && !inProgress.current) leave();
  }, [alreadySignedIn, leave]);

  // Returning from an emailed sign-in link. Guarded by a ref (not effect cleanup) so React
  // StrictMode's double effect run cannot cancel or repeat the one-time link completion.
  const runSignInRef = useRef(runSignIn);
  useEffect(() => {
    runSignInRef.current = runSignIn;
  });
  useEffect(() => {
    if (!enabled || authLoading || user || linkHandled.current) return;
    linkHandled.current = true;
    const url = window.location.href;
    void isEmailSignInLink(url).then(async (isLink) => {
      if (!isLink) return;
      const stored = getStoredSignInEmail();
      if (!stored) {
        setNeedsEmail(true);
        return;
      }
      try {
        await runSignInRef.current(() => completeEmailSignIn(stored, url));
      } catch {
        setNeedsEmail(true);
      }
    });
  }, [enabled, authLoading, user]);

  async function social(kind: "google" | "apple") {
    setSocialError(null);
    setSocialBusy(kind);
    try {
      await runSignIn(kind === "google" ? signInWithGoogle : signInWithApple);
    } catch (error) {
      if (!isUserCancellation(error)) setSocialError(t(`errors.${mapAuthError(error)}`));
    } finally {
      setSocialBusy(null);
    }
  }

  if (!enabled) return <SignInUnavailable />;

  if (authLoading || (session.status === "loading" && user && !signInStarted)) {
    return (
      <PageFrame>
        <div aria-busy="true" className="w-full max-w-md">
          <p role="status" className="sr-only">
            {t("gate.loading")}
          </p>
          <Skeleton tone="dark" className="h-96 w-full" />
        </div>
      </PageFrame>
    );
  }

  return (
    <PageFrame>
      <div className="enter flex w-full max-w-md flex-col gap-8">
        <header className="text-center">
          <h1 className="type-h1 text-ctx-heading">{t("signInPage.title")}</h1>
          <p className="mt-4 type-body text-ctx-body">{t("signInPage.lead")}</p>
        </header>

        <Card
          variant="dark"
          className="flex flex-col gap-6"
          aria-busy={finishing || undefined}
        >
          {finishing ? (
            <p role="status" className="py-8 text-center type-lead text-ctx-heading">
              {t("signInPage.redirecting")}
            </p>
          ) : sessionError ? (
            <div className="flex flex-col gap-4">
              <h2 className="type-h3 text-ctx-heading">
                {t("signInPage.session.title")}
              </h2>
              <ErrorNotice>{sessionError}</ErrorNotice>
              <div className="flex flex-wrap gap-3">
                <Button onClick={() => void finish()}>
                  {t("signInPage.session.retry")}
                </Button>
                <Button
                  variant="secondary"
                  onClick={() => {
                    inProgress.current = false;
                    setSignInStarted(false);
                    setSessionError(null);
                    void firebaseSignOut();
                  }}
                >
                  {t("signInPage.session.signOut")}
                </Button>
              </div>
            </div>
          ) : (
            <>
              {needsEmail ? (
                <EmailLinkSignIn
                  next={next}
                  confirmMode
                  onSignIn={runSignIn}
                  completeWith={(email) =>
                    completeEmailSignIn(email, window.location.href)
                  }
                />
              ) : (
                <>
                  <section
                    aria-labelledby="sign-in-phone-heading"
                    className="flex flex-col gap-4"
                  >
                    <h2 id="sign-in-phone-heading" className="type-h3 text-ctx-heading">
                      {t("signInPage.phone.heading")}
                    </h2>
                    <PhoneSignIn onSignIn={runSignIn} />
                  </section>

                  <div
                    className="flex items-center gap-4"
                    role="separator"
                    aria-label={t("signInPage.or")}
                  >
                    <span aria-hidden="true" className="h-px flex-1 bg-ctx-line" />
                    <span aria-hidden="true" className="type-label text-ctx-muted">
                      {t("signInPage.or")}
                    </span>
                    <span aria-hidden="true" className="h-px flex-1 bg-ctx-line" />
                  </div>

                  <div className="flex flex-col gap-3">
                    <Button
                      variant="secondary"
                      size="lg"
                      disabled={socialBusy !== null}
                      loading={socialBusy === "google"}
                      loadingLabel={t("signInPage.working")}
                      onClick={() => void social("google")}
                    >
                      {t("signInPage.google")}
                    </Button>
                    {isAppleSignInEnabled() ? (
                      <Button
                        variant="secondary"
                        size="lg"
                        disabled={socialBusy !== null}
                        loading={socialBusy === "apple"}
                        loadingLabel={t("signInPage.working")}
                        onClick={() => void social("apple")}
                      >
                        {t("signInPage.apple")}
                      </Button>
                    ) : null}
                    {socialError ? (
                      <p role="alert" className="type-body-sm text-ctx-error">
                        {socialError}
                      </p>
                    ) : null}
                  </div>

                  <EmailLinkSignIn next={next} onSignIn={runSignIn} />
                  <EmailPasswordSignIn onSignIn={runSignIn} />
                </>
              )}
            </>
          )}
        </Card>
      </div>
    </PageFrame>
  );
}
