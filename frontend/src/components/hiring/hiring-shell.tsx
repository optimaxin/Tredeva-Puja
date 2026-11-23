import type { ReactNode } from "react";
import { Section } from "@/components/ui/section";

/** Frame for the public hiring pages: heading, lead, content. No login, no portal tabs. */
export function HiringShell({
  title,
  lead,
  children,
}: {
  title: string;
  lead?: string;
  children: ReactNode;
}) {
  return (
    <Section variant="ivory" underNav size="compact" innerClassName="flex flex-col gap-8">
      <header className="max-w-2xl">
        <h1 className="type-h1 text-ctx-heading">{title}</h1>
        {lead ? <p className="mt-4 type-lead text-ctx-body">{lead}</p> : null}
      </header>
      <div className="max-w-3xl">{children}</div>
    </Section>
  );
}
