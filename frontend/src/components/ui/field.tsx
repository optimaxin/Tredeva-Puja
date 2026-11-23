import { ChevronDownIcon } from "lucide-react";
import { useId, type ComponentProps, type ReactNode } from "react";
import { cn } from "@/lib/utils";

const control = [
  "block w-full rounded-md border-[1.5px] border-ctx-field-border bg-ctx-field px-5 py-4 text-base text-ctx-field-text",
  "min-h-14 font-body leading-snug placeholder:text-ctx-placeholder",
  "transition-[border-color,box-shadow] duration-200 ease-in-out",
  "focus:border-ctx-field-focus focus:shadow-[0_0_0_4px_var(--ctx-field-halo)] focus:outline-none",
  "disabled:cursor-not-allowed disabled:opacity-60",
  "aria-invalid:border-ctx-error",
].join(" ");

export interface LabelProps extends ComponentProps<"label"> {
  /** Adds a visual (and not announced) required marker. Set `required` on the control too. */
  required?: boolean;
}

/** Form label (14px / 500; 16px in Hindi). Colour follows the surface. */
export function Label({ required, className, children, ...props }: LabelProps) {
  return (
    <label className={cn("mb-2 block type-label text-ctx-heading", className)} {...props}>
      {children}
      {required ? (
        <span aria-hidden="true" className="ml-1 text-ctx-eyebrow">
          *
        </span>
      ) : null}
    </label>
  );
}

export interface InputProps extends ComponentProps<"input"> {
  /** Marks the control invalid (red border, aria-invalid). */
  invalid?: boolean;
  /** JetBrains Mono, centred, wide tracking: OTPs and verification codes. */
  mono?: boolean;
}

/** Text input (design.md §5.6): 12px radius, 1.5px border, gold focus border + 4px halo. */
export function Input({ invalid, mono, className, type = "text", ...props }: InputProps) {
  return (
    <input
      type={type}
      aria-invalid={invalid || undefined}
      className={cn(
        control,
        mono && "text-center font-mono text-xl tracking-[0.5em]",
        className,
      )}
      {...props}
    />
  );
}

export interface TextareaProps extends ComponentProps<"textarea"> {
  invalid?: boolean;
}

export function Textarea({ invalid, className, ...props }: TextareaProps) {
  return (
    <textarea
      aria-invalid={invalid || undefined}
      className={cn(control, "min-h-32 resize-y", className)}
      {...props}
    />
  );
}

export interface SelectProps extends ComponentProps<"select"> {
  invalid?: boolean;
}

/** Native <select> (best on mobile) with the same border treatment and a gold chevron. */
export function Select({ invalid, className, children, ...props }: SelectProps) {
  return (
    <div className="relative">
      <select
        aria-invalid={invalid || undefined}
        className={cn(control, "field-select cursor-pointer pr-12", className)}
        {...props}
      >
        {children}
      </select>
      <ChevronDownIcon
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 right-4 size-5 -translate-y-1/2 text-ctx-accent"
      />
    </div>
  );
}

export interface FieldProps {
  label: ReactNode;
  /** Helper text under the control. */
  hint?: ReactNode;
  /** Error text; also sets aria-invalid on the control. */
  error?: ReactNode;
  required?: boolean;
  className?: string;
  /** Render prop: spread the received props onto Input / Select / Textarea. */
  children: (control: {
    id: string;
    required?: boolean;
    invalid?: boolean;
    "aria-describedby"?: string;
  }) => ReactNode;
}

/**
 * Label + control + hint/error wired together (ids, aria-describedby, aria-invalid):
 *   <Field label="City" hint="Where the puja will take place">
 *     {(p) => <Input {...p} name="city" />}
 *   </Field>
 */
export function Field({ label, hint, error, required, className, children }: FieldProps) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [errorId, hintId].filter(Boolean).join(" ") || undefined;
  return (
    <div className={className}>
      <Label htmlFor={id} required={required}>
        {label}
      </Label>
      {children({ id, required, invalid: !!error, "aria-describedby": describedBy })}
      {error ? (
        <p id={errorId} role="alert" className="mt-2 type-body-sm text-ctx-error">
          {error}
        </p>
      ) : null}
      {hint ? (
        <p id={hintId} className="mt-2 type-body-sm text-ctx-muted">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
