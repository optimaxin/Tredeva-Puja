"use client";

import { useTranslations } from "next-intl";
import {
  lockedPermissions,
  PERMISSION_GROUPS,
  permissionMessageKey,
  togglePermission,
  type Permission,
} from "@/lib/permissions";

/**
 * The feature checklist: grouped checkboxes with plain-language descriptions. Ticking any
 * other pandit feature switches "see applications" on, and that one stays locked while the
 * others are on (the API rejects a set that has one without it).
 */
export function PermissionChecklist({
  value,
  onChange,
  disabled = false,
  legend,
}: {
  value: readonly Permission[];
  onChange: (next: Permission[]) => void;
  disabled?: boolean;
  legend: string;
}) {
  const t = useTranslations("permissions");
  const locked = lockedPermissions(value);
  return (
    <fieldset className="flex flex-col gap-5" disabled={disabled}>
      <legend className="mb-2 type-label text-ctx-heading">{legend}</legend>
      {PERMISSION_GROUPS.map((group) => (
        <div key={group.key} className="flex flex-col gap-3">
          <p className="type-eyebrow text-ctx-muted">{t(`groups.${group.key}`)}</p>
          {group.permissions.map((permission) => {
            const key = permissionMessageKey(permission);
            const checked = value.includes(permission);
            const isLocked = locked.includes(permission);
            return (
              <label
                key={permission}
                className="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border border-ctx-line p-3 has-[:checked]:border-gold/60 has-[:checked]:bg-gold/10"
              >
                <input
                  type="checkbox"
                  className="mt-1 size-5 shrink-0 accent-[var(--color-gold)]"
                  checked={checked}
                  disabled={isLocked}
                  onChange={(e) =>
                    onChange(togglePermission(value, permission, e.target.checked))
                  }
                />
                <span className="flex flex-col gap-1">
                  <span className="type-label text-ctx-heading">
                    {t(`items.${key}.label` as "items.pandits_view.label")}
                  </span>
                  <span className="type-body-sm text-ctx-body">
                    {t(`items.${key}.description` as "items.pandits_view.description")}
                  </span>
                  {isLocked ? (
                    <span className="type-body-sm text-ctx-muted">{t("lockedHint")}</span>
                  ) : null}
                </span>
              </label>
            );
          })}
        </div>
      ))}
    </fieldset>
  );
}
