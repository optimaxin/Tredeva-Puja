import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";

export interface BreadcrumbItem {
  label: string;
  /** Locale-free href; omit on the current page. */
  href?: string;
}

/** Visible breadcrumb trail; the same trail is emitted as BreadcrumbList JSON-LD by the page. */
export function Breadcrumbs({ items }: { items: BreadcrumbItem[] }) {
  const tb = useTranslations("pages.breadcrumb");
  const all: BreadcrumbItem[] = [{ label: tb("home"), href: "/" }, ...items];
  return (
    <nav aria-label={tb("label")} className="enter type-body-sm text-ctx-muted">
      <ol className="flex flex-wrap items-center gap-2">
        {all.map((c, i) => {
          const last = i === all.length - 1;
          return (
            <li key={`${c.label}-${i}`} className="flex items-center gap-2">
              {i > 0 ? <span aria-hidden="true">/</span> : null}
              {last || !c.href ? (
                <span
                  aria-current={last ? "page" : undefined}
                  className={last ? "text-ctx-heading" : undefined}
                >
                  {c.label}
                </span>
              ) : (
                <Link
                  href={c.href}
                  className="-my-2.5 inline-block py-2.5 hover:text-gold"
                >
                  {c.label}
                </Link>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
