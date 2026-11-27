import { ClipboardCheckIcon, FileTextIcon, UserCheckIcon, VideoIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Section } from "@/components/ui/section";
import { Link } from "@/i18n/navigation";

const STEPS = [
  { key: "apply", Icon: FileTextIcon },
  { key: "review", Icon: ClipboardCheckIcon },
  { key: "interview", Icon: VideoIcon },
  { key: "account", Icon: UserCheckIcon },
] as const;

/** /become-a-pandit: why join, how hiring works, what to keep ready. No login anywhere. */
export function HiringLanding() {
  const t = useTranslations("hiring.landing");
  return (
    <Section
      variant="ivory"
      underNav
      size="compact"
      innerClassName="flex flex-col gap-10"
    >
      <header className="max-w-2xl">
        <h1 className="type-h1 text-ctx-heading">{t("title")}</h1>
        <p className="mt-4 type-lead text-ctx-body">{t("lead")}</p>
        <div className="mt-6 flex flex-wrap gap-3">
          <Button asChild size="lg">
            <Link href="/become-a-pandit/apply">{t("cta")}</Link>
          </Button>
          <Button asChild size="lg" variant="secondary-light">
            <Link href="/become-a-pandit/status">{t("statusCta")}</Link>
          </Button>
          <Button asChild size="lg" variant="link">
            <Link href="/pandit/sign-in">{t("panditLogin")}</Link>
          </Button>
        </div>
      </header>

      <div>
        <h2 className="type-h2 text-ctx-heading">{t("stepsTitle")}</h2>
        <ol className="mt-5 grid gap-4 sm:grid-cols-2">
          {STEPS.map(({ key, Icon }, i) => (
            <li key={key}>
              <Card className="flex h-full gap-4">
                <Icon
                  aria-hidden="true"
                  className="mt-1 size-6 shrink-0 text-ctx-accent"
                />
                <div>
                  <h3 className="type-h4 text-ctx-heading">
                    {i + 1}. {t(`steps.${key}.title`)}
                  </h3>
                  <p className="mt-1 type-body-sm text-ctx-body">
                    {t(`steps.${key}.body`)}
                  </p>
                </div>
              </Card>
            </li>
          ))}
        </ol>
      </div>

      <div className="max-w-2xl">
        <h2 className="type-h2 text-ctx-heading">{t("readyTitle")}</h2>
        <ul className="mt-4 list-disc pl-5 type-body text-ctx-body">
          <li>{t("ready.photo")}</li>
          <li>{t("ready.aadhaar")}</li>
          <li>{t("ready.pan")}</li>
          <li>{t("ready.certificates")}</li>
          <li>{t("ready.schedule")}</li>
        </ul>
        <p className="mt-4 type-body-sm text-ctx-muted">{t("privacy")}</p>
      </div>
    </Section>
  );
}
