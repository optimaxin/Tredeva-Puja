"use client";

import { UserRoundIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Link, usePathname } from "@/i18n/navigation";
import { signInHref } from "@/lib/auth/safe-redirect";
import { cn } from "@/lib/utils";

/**
 * Link to the sign-in page that returns to the current page afterwards. `compact` collapses it
 * to an icon button below the `xl` breakpoint, where the header is tight.
 */
export function SignInButton({
  className,
  compact = false,
  onNavigate,
}: {
  className?: string;
  compact?: boolean;
  /** Called when the link is followed (e.g. to close the mobile menu). */
  onNavigate?: () => void;
}) {
  const t = useTranslations("auth");
  const pathname = usePathname();
  return (
    <Button
      asChild
      variant="ghost"
      size="sm"
      className={cn(compact && "max-xl:size-11 max-xl:px-0", className)}
    >
      <Link
        href={signInHref(pathname)}
        aria-label={compact ? t("signIn") : undefined}
        onClick={onNavigate}
      >
        {compact ? (
          <UserRoundIcon aria-hidden="true" className="size-6 stroke-[1.75] xl:hidden" />
        ) : null}
        <span className={cn(compact && "max-xl:hidden")}>{t("signIn")}</span>
      </Link>
    </Button>
  );
}
