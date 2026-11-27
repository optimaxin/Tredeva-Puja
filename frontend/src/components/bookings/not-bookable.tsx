import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Section } from "@/components/ui/section";
import { Link } from "@/i18n/navigation";

/** A published puja that has no priced mode yet: it cannot be booked (PUJA_NOT_BOOKABLE). */
export function NotBookable({ slug }: { slug: string }) {
  const t = useTranslations("booking.notBookable");
  return (
    <Section variant="ivory" underNav size="compact">
      <Card variant="cream" className="flex max-w-xl flex-col items-start gap-4">
        <h1 className="type-h2 text-ctx-heading">{t("title")}</h1>
        <p className="type-body text-ctx-body">{t("body")}</p>
        <div className="flex flex-col gap-3 sm:flex-row">
          <Button asChild variant="primary-light">
            <Link href={`/pujas/${slug}`}>{t("back")}</Link>
          </Button>
          <Button asChild variant="secondary-light">
            <Link href="/pujas">{t("all")}</Link>
          </Button>
        </div>
      </Card>
    </Section>
  );
}
