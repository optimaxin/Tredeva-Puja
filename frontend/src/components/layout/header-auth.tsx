"use client";

import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/lib/firebase";
import { useSession } from "@/lib/session";
import { AccountMenu } from "./account-menu";
import { SignInButton } from "./sign-in-button";

/**
 * Desktop/tablet header slot: a sign-in button when signed out, the avatar menu when signed in.
 * While auth is resolving it reserves the space so the header never shifts.
 */
export function HeaderAuth({ className }: { className?: string }) {
  const { loading, enabled, user } = useAuth();
  const { status } = useSession();

  let content;
  if (enabled && (loading || (user && status === "loading"))) {
    content = <Skeleton tone="dark" className="size-11 rounded-full" />;
  } else if (user) {
    // Also when the API call failed (status "error"): the menu still offers sign out.
    content = <AccountMenu />;
  } else {
    content = <SignInButton compact />;
  }
  return <div className={className}>{content}</div>;
}
