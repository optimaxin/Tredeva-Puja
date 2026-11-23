import { FlaskConicalIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

/**
 * Small visible "Sample content" label. Every block that renders data from
 * src/content/sample/* carries one. Reads the surface colour, so it works on dark and light.
 */
export function SampleTag({ className }: { className?: string }) {
  const t = useTranslations("pages.sample");
  return (
    <Badge variant="neutral" className={cn("gap-1.5 border-dashed", className)}>
      <FlaskConicalIcon aria-hidden="true" />
      {t("tag")}
    </Badge>
  );
}

/** One-line explanation, shown once near the top of a sample page. */
export function SampleNote({ className }: { className?: string }) {
  const t = useTranslations("pages.sample");
  return <p className={cn("type-body-sm text-ctx-muted", className)}>{t("note")}</p>;
}
