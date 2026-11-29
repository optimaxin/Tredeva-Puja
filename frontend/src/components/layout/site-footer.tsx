import { SmartphoneIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { GrainTexture, Logo, Lotus } from "@/components/art";
import { Badge } from "@/components/ui/badge";
import { Divider } from "@/components/ui/divider";
import { Container } from "@/components/ui/section";
import { Link } from "@/i18n/navigation";
import { COMPANY_NAME } from "@/lib/brand";

type FooterLink = { label: string; href?: string };

/**
 * Footer (design.md §5.7): indigo-deep, three link columns with gold headings, an
 * "App coming soon" panel (no fake store badges), hairline divider and a copyright row
 * with a small lotus accent. Items without a real page yet render as plain muted text.
 */
export function SiteFooter() {
  const t = useTranslations("footer");
  const year = new Date().getFullYear();

  const columns: { heading: string; links: FooterLink[] }[] = [
    {
      heading: t("services.heading"),
      links: [
        { label: t("services.inPerson"), href: "/pujas" },
        { label: t("services.live"), href: "/pujas" },
        { label: t("services.recorded"), href: "/library" },
        { label: t("services.chadava"), href: "/chadava" },
        { label: t("services.templePujas"), href: "/temples" },
      ],
    },
    {
      heading: t("company.heading"),
      links: [
        { label: t("company.about"), href: "/about" },
        { label: t("company.becomePandit"), href: "/become-a-pandit" },
        { label: t("company.panditLogin"), href: "/pandit/sign-in" },
        { label: t("company.careers") },
        { label: t("company.blog") },
        { label: t("company.press") },
        { label: t("company.contact") },
      ],
    },
    {
      heading: t("legal.heading"),
      links: [
        { label: t("legal.terms") },
        { label: t("legal.privacy") },
        { label: t("legal.refunds") },
      ],
    },
  ];

  return (
    <footer className="surface-dark relative isolate overflow-clip bg-indigo-deep text-on-dark">
      <GrainTexture opacity={0.035} />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-40 -right-40 size-[420px] rounded-full bg-gold/[0.07] blur-[120px]"
      />
      <Container className="relative z-10 pt-16 pb-8 md:pt-24">
        <div className="grid gap-x-gutter gap-y-14 lg:grid-cols-12">
          <div className="flex flex-col gap-8 lg:col-span-5">
            <div className="flex flex-col gap-5">
              <Logo tone="dark" />
              <p className="max-w-[22ch] type-h3 text-ctx-heading measure">
                {t("tagline")}
              </p>
            </div>
            <div className="flex max-w-sm items-center gap-4 rounded-lg border border-dark-border bg-dark-surface-elevated px-5 py-4">
              <SmartphoneIcon
                aria-hidden="true"
                className="size-8 shrink-0 stroke-[1.5] text-gold"
              />
              <div className="flex flex-col items-start gap-2">
                <p className="type-body-sm font-medium text-ctx-heading">
                  {t("app.title")}
                </p>
                <Badge variant="gold">{t("app.soon")}</Badge>
              </div>
            </div>
          </div>

          <div className="grid gap-x-gutter gap-y-10 sm:grid-cols-3 lg:col-span-7 lg:pl-8">
            {columns.map((col) => (
              <nav key={col.heading} aria-label={col.heading}>
                <h2 className="mb-3 type-eyebrow text-gold">{col.heading}</h2>
                <ul>
                  {col.links.map((link) => (
                    <li key={link.label}>
                      {link.href ? (
                        <Link
                          href={link.href}
                          className="flex min-h-11 items-center type-body-sm text-on-dark-muted transition-colors duration-200 hover:text-gold"
                        >
                          {link.label}
                        </Link>
                      ) : (
                        <span
                          aria-disabled="true"
                          className="flex min-h-11 cursor-default items-center type-body-sm text-on-dark-muted"
                        >
                          {link.label}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
                {col.heading === t("legal.heading") ? (
                  <p className="mt-1 type-body-sm text-on-dark-muted italic">
                    {t("legal.soon")}
                  </p>
                ) : null}
              </nav>
            ))}
          </div>
        </div>

        <div className="mt-16 border-t border-dark-border pt-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="flex items-center gap-3 type-body-sm text-on-dark-muted">
              <Lotus aria-hidden="true" className="h-auto w-9 shrink-0 text-gold" />
              <span>
                {t("copyright", { year, company: COMPANY_NAME })}
                <span aria-hidden="true"> · </span>
                <span className="sr-only">, </span>
                {t("madeIn")}
              </span>
            </p>
            <Divider variant="wave" className="hidden w-40 sm:block" />
          </div>
        </div>
      </Container>
    </footer>
  );
}
