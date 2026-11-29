"use client";

import { useEffect, type ReactNode } from "react";
import { RouteGate } from "@/components/auth/route-gate";
import { SignInUnavailable } from "@/components/auth/sign-in-view";
import { Skeleton } from "@/components/ui/skeleton";
import { usePathname, useRouter } from "@/i18n/navigation";
import { useAuth } from "@/lib/firebase";
import { useSession } from "@/lib/session";
import { isChangePasswordPath, templePasswordRedirect } from "@/lib/temple-portal/access";
import { TemplePortalProvider } from "./portal-context";

function PasswordGate({ children }: { children: ReactNode }) {
  const { me } = useSession();
  const pathname = usePathname();
  const router = useRouter();
  const target = templePasswordRedirect(me?.mustChangePassword, pathname);

  useEffect(() => {
    if (target) router.replace(target);
  }, [target, router]);

  if (target) {
    return (
      <div aria-busy="true" className="mx-auto w-full max-w-3xl p-6">
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }
  // The forced password page runs BEFORE the temple profile can load: the API answers every
  // /temple/* call with 403 PASSWORD_CHANGE_REQUIRED until the password is changed.
  if (isChangePasswordPath(pathname) && me?.mustChangePassword) return <>{children}</>;
  return <TemplePortalProvider>{children}</TemplePortalProvider>;
}

/**
 * The temple portal gate: signed in with the `temple_admin` role (RouteGate), then the forced
 * first-login password change (like /pandit/change-password), then the membership
 * (TemplePortalProvider: 403 TEMPLE_ACCESS_DENIED shows an explanation). Customer and admin
 * accounts get the 403 view. UX only: the API enforces every call.
 */
export function TempleAccessGate({ children }: { children: ReactNode }) {
  const { enabled } = useAuth();
  if (!enabled) return <SignInUnavailable />;
  return (
    <RouteGate require="temple" signInVariant="temple">
      <PasswordGate>{children}</PasswordGate>
    </RouteGate>
  );
}
