import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

/**
 * A short handwritten margin note (Caveat via --font-caveat, which the home page wrapper
 * provides). Decorative emphasis only: keep to a few words. In Hindi, Caveat has no
 * Devanagari glyphs, so the browser falls through to the Hindi display face.
 */
export function ScriptNote({ className, style, ...props }: ComponentProps<"span">) {
  return (
    <span
      className={cn(
        "inline-block text-[1.5rem] leading-tight text-ctx-accent [html:lang(hi)_&]:text-[1.25rem]",
        className,
      )}
      style={{ fontFamily: "var(--font-caveat), var(--font-hindi)", ...style }}
      {...props}
    />
  );
}
