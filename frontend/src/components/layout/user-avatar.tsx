"use client";

import { useState } from "react";
import type { Me } from "@/lib/api/identity";
import { cn } from "@/lib/utils";

/** First letter of the name (or email/phone) for the avatar fallback. */
export function avatarInitial(
  me: Pick<Me, "displayName" | "email" | "phone"> | null,
): string {
  const source = me?.displayName?.trim() || me?.email?.trim() || me?.phone?.trim() || "";
  const first = Array.from(source.replace(/^\+/, ""))[0];
  return first ? first.toUpperCase() : "?";
}

/** Round avatar: the account photo when there is one, otherwise a gold initial. Decorative. */
export function UserAvatar({
  me,
  className,
}: {
  me: Pick<Me, "displayName" | "email" | "phone" | "photoUrl"> | null;
  className?: string;
}) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const photo = me?.photoUrl && me.photoUrl !== failedUrl ? me.photoUrl : null;
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-full bg-gold font-ui text-base font-semibold text-indigo-deep",
        className,
      )}
    >
      {photo ? (
        // eslint-disable-next-line @next/next/no-img-element -- external provider photo, tiny, decorative
        <img
          src={photo}
          alt=""
          referrerPolicy="no-referrer"
          className="size-full object-cover"
          onError={() => setFailedUrl(photo)}
        />
      ) : (
        avatarInitial(me)
      )}
    </span>
  );
}
