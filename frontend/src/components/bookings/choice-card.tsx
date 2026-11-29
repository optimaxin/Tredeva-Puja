import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * A big, thumb-friendly radio option. The real <input type="radio"> stays in the page (visually
 * hidden) so keyboard and screen-reader behaviour is native; the card is its label.
 */
export function ChoiceCard({
  name,
  value,
  checked,
  disabled,
  onChange,
  title,
  children,
  aside,
}: {
  name: string;
  value: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (value: string) => void;
  title: ReactNode;
  children?: ReactNode;
  aside?: ReactNode;
}) {
  return (
    <label
      className={cn(
        "flex min-h-14 cursor-pointer flex-wrap items-start gap-x-4 gap-y-1 rounded-lg border-[1.5px] bg-warm-white p-4 transition-colors has-[:focus-visible]:ring-4 has-[:focus-visible]:ring-gold/40 min-[421px]:flex-nowrap",
        checked ? "border-gold bg-gold/10" : "border-ink/15 hover:border-gold/60",
        disabled && "cursor-not-allowed opacity-60",
      )}
    >
      <input
        type="radio"
        name={name}
        value={value}
        checked={checked}
        disabled={disabled}
        onChange={() => onChange(value)}
        className="peer sr-only"
      />
      <span
        aria-hidden="true"
        className={cn(
          "mt-1 grid size-5 shrink-0 place-items-center rounded-full border-2",
          checked ? "border-gold-ink" : "border-ink/40",
        )}
      >
        {checked ? <span className="size-2.5 rounded-full bg-gold-ink" /> : null}
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-1 max-[420px]:basis-[calc(100%-2.3rem)]">
        <span className="type-label text-ctx-heading">{title}</span>
        {children ? <span className="type-body-sm text-ctx-body">{children}</span> : null}
      </span>
      {aside ? (
        <span className="shrink-0 font-ui font-semibold text-ctx-heading max-[420px]:basis-full max-[420px]:pl-9">
          {aside}
        </span>
      ) : null}
    </label>
  );
}
