import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

/**
 * Visible marker on every block that shows SAMPLE content (see src/lib/sample-content.ts).
 * Only ever rendered when SHOW_SAMPLE_CONTENT is true. `data-sample` lets tests find it.
 */
export function SampleTag({ className }: { className?: string }) {
  const t = useTranslations("home.sample");
  return (
    <Badge variant="neutral" data-sample="tag" className={cn("type-label", className)}>
      {t("tag")}
    </Badge>
  );
}
