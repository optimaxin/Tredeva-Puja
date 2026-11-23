"use client";

import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { Particles } from "@/components/art";
import { Badge } from "@/components/ui/badge";
import { Section } from "@/components/ui/section";
import { useAuth } from "@/lib/firebase";
import { useSession } from "@/lib/session";
import { PhoneVerification } from "./phone-verification";
import { RouteGate } from "./route-gate";
import { SignInUnavailable } from "./sign-in-view";

function VerifyStep() {
  const t = useTranslations("auth.phoneGate");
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
      data-testid="phone-gate"
    >
      <div className="enter flex w-full max-w-md flex-col items-center gap-6">
        <Badge variant="gold">{t("badge")}</Badge>
        <PhoneVerification
          variant="dark"
          headingAs="h1"
          heading={t("title")}
          description={t("description")}
          // Success updates `me` in the session, which swaps this step for the children.
          onVerified={() => {}}
        />
      </div>
    </Section>
  );
}

/**
 * Wraps anything that must only be reachable with a verified phone number (booking).
 * Signed-out visitors are sent to /sign-in?next=<this page> (RouteGate); signed-in users whose
 * phone is already verified see the children at once, with no verification UI and no extra
 * requests; everyone else sees the phone verification step first. UX only: the API refuses
 * booking calls with 403 PHONE_NOT_VERIFIED regardless.
 */
export function PhoneGate({ children }: { children: ReactNode }) {
  const { enabled } = useAuth();
  if (!enabled) return <SignInUnavailable />;
  return (
    <RouteGate require="signed-in">
      <PhoneGateContent>{children}</PhoneGateContent>
    </RouteGate>
  );
}

function PhoneGateContent({ children }: { children: ReactNode }) {
  const { me } = useSession();
  if (me?.phoneVerified) return <>{children}</>;
  return <VerifyStep />;
}
