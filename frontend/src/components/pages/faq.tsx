import { PlusIcon } from "lucide-react";
import { cn } from "@/lib/utils";

export interface FaqItem {
  q: string;
  a: string;
}

/**
 * Accessible accordion on native <details>/<summary>: keyboard operable and announced
 * (expanded/collapsed) by browsers and screen readers, and it works without JavaScript.
 * The shared `name` makes it exclusive (opening one closes the others) where supported.
 * Colours follow the surrounding <Section> (--ctx-*).
 */
export function Faq({
  items,
  name,
  className,
}: {
  items: FaqItem[];
  name: string;
  className?: string;
}) {
  return (
    <div className={cn("border-t border-ctx-line", className)}>
      {items.map((item, i) => (
        <details
          key={item.q}
          name={name}
          // The first answer is open so the section never looks like a bare list of links.
          open={i === 0 || undefined}
          className="group border-b border-ctx-line"
        >
          <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-6 py-4 type-h3 text-ctx-heading transition-colors duration-200 marker:hidden hover:text-ctx-accent focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-gold [&::-webkit-details-marker]:hidden">
            <span className="text-balance">{item.q}</span>
            <span
              aria-hidden="true"
              className="flex size-9 shrink-0 items-center justify-center rounded-full border border-ctx-line text-ctx-accent transition-transform duration-300 group-open:rotate-45 motion-reduce:transition-none"
            >
              <PlusIcon className="size-5" />
            </span>
          </summary>
          <p className="pb-6 type-body text-ctx-body measure">{item.a}</p>
        </details>
      ))}
    </div>
  );
}
