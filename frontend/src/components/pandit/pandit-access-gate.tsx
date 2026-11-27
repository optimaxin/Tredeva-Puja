"use client";

import { useEffect, type ReactNode } from "react";
import { RouteGate } from "@/components/auth/route-gate";
import { SignInUnavailable } from "@/components/auth/sign-in-view";
import { usePathname, useRouter } from "@/i18n/navigation";
import { useAuth } from "@/lib/firebase";
import { useSession } from "@/lib/session";
import { Skeleton } from "@/components/ui/skeleton";

export const CHANGE_PASSWORD_PATH = "/pandit/change-password";

/**
 * Where the pandit portal sends a signed-in user: to the password page while an admin-issued
 * temporary password is still in place, and nowhere else. Pure so it can be tested.
 */
export function passwordRedirect(
  mustChangePassword: boolean | undefined,
  pathname: string,
): string | null {
  if (!mustChangePassword) return null;
  return pathname === CHANGE_PASSWORD_PATH ||
    pathname.startsWith(`${CHANGE_PASSWORD_PATH}/`)
    ? null
    : CHANGE_PASSWORD_PATH;
}

function PasswordGate({ children }: { children: ReactNode }) {
  const { me } = useSession();
  const pathname = usePathname();
  const router = useRouter();
  const target = passwordRedirect(me?.mustChangePassword, pathname);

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
  return <>{children}</>;
}

/**
 * The pandit portal gate: signed in (RouteGate), then, for an account an admin created, the
 * temporary password must be changed before anything else. Pandit accounts are created by us
 * from a hiring application, so there is no phone-verification step here (that is a booking
 * rule for customers). UX only: the API enforces with 403 PASSWORD_CHANGE_REQUIRED.
 */
export function PanditAccessGate({ children }: { children: ReactNode }) {
  const { enabled } = useAuth();
  if (!enabled) return <SignInUnavailable />;
  return (
    <RouteGate require="signed-in" signInVariant="pandit">
      <PasswordGate>{children}</PasswordGate>
    </RouteGate>
  );
}
