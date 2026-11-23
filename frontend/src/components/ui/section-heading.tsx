import type { ElementType, ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Eyebrow } from "./eyebrow";

export interface SectionHeadingProps {
  /** Small uppercase label above the heading. */
  eyebrow?: ReactNode;
  /** The heading text. Wrap one word in <Accent> for the gold emphasis. */
  title: ReactNode;
  /** Supporting paragraph (Body Large, max 680px). */
  lead?: ReactNode;
  align?: "left" | "center";
  /** Semantic tag. Default h2. Use "h1" once per page. */
  as?: "h1" | "h2" | "h3";
  /** Visual size, independent of the tag: display (hero only) | h1 | h2 (default). */
  size?: "display" | "h1" | "h2";
  id?: string;
  className?: string;
}

const sizeClass = { display: "type-display", h1: "type-h1", h2: "type-h2" } as const;

/** Inline gold emphasis for one word of a heading. Gold on dark, gold-ink on light. */
export function Accent({ children }: { children: ReactNode }) {
  return <span className="text-ctx-accent">{children}</span>;
}

/** Eyebrow + display heading + optional lead. Colours follow the surrounding <Section>. */
export function SectionHeading({
  eyebrow,
  title,
  lead,
  align = "left",
  as: Tag = "h2",
  size = "h2",
  id,
  className,
}: SectionHeadingProps) {
  const center = align === "center";
  return (
    <div
      className={cn(
        "flex flex-col gap-4",
        center && "items-center text-center",
        className,
      )}
    >
      {eyebrow ? <Eyebrow rule={!center}>{eyebrow}</Eyebrow> : null}
      {(() => {
        const H: ElementType = Tag;
        return (
          <H id={id} className={cn(sizeClass[size], "text-ctx-heading")}>
            {title}
          </H>
        );
      })()}
      {lead ? <p className="type-lead text-ctx-body measure">{lead}</p> : null}
    </div>
  );
}
