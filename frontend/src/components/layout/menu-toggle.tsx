import { cn } from "@/lib/utils";

/**
 * Three-line hamburger that animates into an X (transform + opacity only).
 * Purely visual: put it inside a labelled <button>. Needs a 44px+ button around it.
 */
export function MenuToggle({ open, className }: { open: boolean; className?: string }) {
  const bar =
    "absolute left-0 block h-0.5 w-full rounded-full bg-current transition-[transform,opacity] duration-300 ease-out";
  return (
    <span aria-hidden="true" className={cn("relative block h-4 w-6", className)}>
      <span className={cn(bar, "top-0", open && "translate-y-[7px] rotate-45")} />
      <span className={cn(bar, "top-[7px]", open && "scale-x-0 opacity-0")} />
      <span className={cn(bar, "top-[14px]", open && "-translate-y-[7px] -rotate-45")} />
    </span>
  );
}
