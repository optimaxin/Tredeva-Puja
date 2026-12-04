import type { Metadata } from "next";
import { hasLocale } from "next-intl";
import { setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import {
  BadgeCheckIcon,
  FlameIcon,
  LandmarkIcon,
  ShieldCheckIcon,
  ZapIcon,
} from "lucide-react";
import {
  DiyaFlame,
  GrainTexture,
  Logo,
  Lotus,
  Mandala,
  MandalaSpinner,
  OmWatermark,
  Particles,
  Wordmark,
  Yantra,
} from "@/components/art";
import { BottomNav } from "@/components/layout/bottom-nav";
import {
  Accent,
  Badge,
  Button,
  Card,
  Container,
  Divider,
  Eyebrow,
  Field,
  FeatureCard,
  Input,
  Pill,
  Reveal,
  RevealStagger,
  Section,
  SectionHeading,
  Select,
  ServiceCard,
  Skeleton,
  SkeletonText,
  StatCounter,
  Textarea,
  TrustBar,
  WaveDivider,
  type SectionVariant,
} from "@/components/ui";
import { routing } from "@/i18n/routing";
import { isDesignGalleryEnabled } from "@/lib/dev-gallery";
import { noIndex } from "@/lib/seo";
import { colorTokens, gallery } from "./_content";

// Decided per request so a production build can opt in at runtime (ENABLE_DESIGN_GALLERY=1).
export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Design system", robots: noIndex };

function Block({
  id,
  title,
  variant = "ivory",
  children,
}: {
  id: string;
  title: string;
  variant?: SectionVariant;
  children: ReactNode;
}) {
  return (
    <Section variant={variant} size="compact" id={id} className="scroll-mt-20">
      <h2 className="mb-8 type-h2 text-ctx-heading">{title}</h2>
      {children}
    </Section>
  );
}

function Row({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <div className={`flex flex-wrap items-center gap-4 ${className}`}>{children}</div>
  );
}

function Caption({ children }: { children: ReactNode }) {
  return <p className="mb-3 type-body-sm text-ctx-muted">{children}</p>;
}

const typeScale = [
  ["type-display", "Display 80 / 48"],
  ["type-h1", "H1 64 / 40"],
  ["type-h2", "H2 48 / 32"],
  ["type-h3", "H3 32 / 24"],
  ["type-lead", "Body Large 24 / 20"],
  ["type-body", "Body 18 / 16"],
  ["type-body-sm", "Body Small 16 / 14"],
  ["type-label", "Label 14"],
  ["type-eyebrow", "Eyebrow 14"],
] as const;

export default async function DesignGalleryPage({
  params,
}: PageProps<"/[locale]/dev/design">) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  if (!isDesignGalleryEnabled()) notFound();
  setRequestLocale(locale);
  const g = gallery[locale === "hi" || locale === "mr" ? "hi" : "en"]; // dev gallery copy exists in en/hi only
  const s = g.sample;

  return (
    <>
      <Section variant="dark" gradient pattern="yantra" patternPosition="right" underNav>
        <Eyebrow rule>Dev only</Eyebrow>
        <h1 className="mt-4 type-h1 text-ctx-heading">{g.title}</h1>
        <p className="mt-4 type-lead text-ctx-body measure">{g.intro}</p>
        <Row className="mt-8">
          {Object.entries(g.sections).map(([key, label]) => (
            <a
              key={key}
              href={`#${key}`}
              className="inline-flex min-h-11 items-center rounded-pill border border-dark-border px-4 type-label text-on-dark transition-colors hover:border-gold hover:text-gold"
            >
              {label}
            </a>
          ))}
        </Row>
      </Section>

      <Block id="tokens" title={g.sections.tokens}>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
          {colorTokens.map((c) => (
            <div
              key={c.name}
              className="overflow-hidden rounded-md border border-ctx-line bg-warm-white"
            >
              <div className={`${c.cls} h-16`} />
              <div className="p-3">
                <p className="type-body-sm font-medium text-ink">{c.name}</p>
                <p className="font-mono text-sm text-ink-muted">{c.hex}</p>
              </div>
            </div>
          ))}
        </div>
        <div className="mt-10 grid gap-6 md:grid-cols-2">
          <div>
            <Caption>radius sm 8 · md 12 · lg 16 · xl 24 · pill 100</Caption>
            <Row>
              {(
                [
                  "rounded-sm",
                  "rounded-md",
                  "rounded-lg",
                  "rounded-xl",
                  "rounded-pill",
                ] as const
              ).map((r) => (
                <div key={r} className={`${r} size-16 border border-ctx-line bg-cream`} />
              ))}
            </Row>
          </div>
          <div>
            <Caption>shadow sm · md · lg · gold</Caption>
            <Row>
              {(["shadow-sm", "shadow-md", "shadow-lg", "shadow-gold"] as const).map(
                (sh) => (
                  <div key={sh} className={`${sh} size-16 rounded-lg bg-warm-white`} />
                ),
              )}
            </Row>
          </div>
          <div className="md:col-span-2">
            <Caption>gradients: hero · gold · dark-to-light · saffron · scrim</Caption>
            <Row>
              {(
                [
                  "bg-grad-hero",
                  "bg-grad-gold",
                  "bg-grad-dark-to-light",
                  "bg-grad-saffron",
                  "bg-grad-scrim bg-ivory",
                ] as const
              ).map((gr) => (
                <div
                  key={gr}
                  className={`${gr} h-16 w-28 rounded-lg border border-ctx-line`}
                />
              ))}
            </Row>
          </div>
        </div>
      </Block>

      <Block id="type" title={g.sections.type} variant="cream">
        <div className="space-y-6">
          {typeScale.map(([cls, name]) => (
            <div
              key={cls}
              className="grid gap-1 md:grid-cols-[180px_1fr] md:items-baseline md:gap-6"
            >
              <p className="font-mono text-sm text-ink-muted">
                {cls} · {name}
              </p>
              <p
                className={`${cls} ${cls === "type-eyebrow" ? "text-ctx-eyebrow" : "text-ctx-heading"}`}
              >
                {cls === "type-display"
                  ? s.heading.split(" ").slice(0, 3).join(" ")
                  : cls === "type-body" || cls === "type-lead"
                    ? s.lead
                    : s.heading}
              </p>
            </div>
          ))}
          <p className="font-mono text-2xl tracking-[0.4em] text-ink">482 913</p>
          <p className="type-body text-ctx-body measure">{s.body}</p>
        </div>
      </Block>

      <Block id="buttons" title={g.sections.buttons} variant="dark">
        <Caption>primary · secondary (dark surfaces) · ghost · link</Caption>
        <Row>
          <Button size="lg">{s.book}</Button>
          <Button size="lg" variant="secondary">
            {s.book}
          </Button>
          <Button size="lg" variant="ghost">
            {s.book}
          </Button>
          <Button variant="link" arrow>
            {s.book}
          </Button>
        </Row>
        <Caption>sizes sm 44 · md 48 · lg 56 · icon 44</Caption>
        <Row>
          <Button size="sm">{s.book}</Button>
          <Button size="md">{s.book}</Button>
          <Button size="lg">{s.book}</Button>
          <Button size="icon" aria-label={s.book}>
            <FlameIcon aria-hidden="true" />
          </Button>
        </Row>
        <Caption>loading · disabled · full width on mobile</Caption>
        <Row>
          <Button loading loadingLabel={s.loadingBtn}>
            {s.loadingBtn}
          </Button>
          <Button disabled>{s.disabled}</Button>
          <Button size="lg" fullWidthMobile>
            {s.book}
          </Button>
        </Row>
      </Block>

      <Block id="buttons-light" title={`${g.sections.buttons} (light)`}>
        <Row>
          <Button variant="primary-light" size="lg">
            {s.book}
          </Button>
          <Button variant="secondary-light" size="lg">
            {s.book}
          </Button>
          <Button variant="ghost" size="lg">
            {s.book}
          </Button>
          <Button variant="link" arrow>
            {s.book}
          </Button>
          <Button variant="primary-light" loading loadingLabel={s.loadingBtn}>
            {s.loadingBtn}
          </Button>
          <Button variant="secondary-light" disabled>
            {s.disabled}
          </Button>
        </Row>
      </Block>

      <Section variant="dark" id="surfaces" size="compact">
        <h2 className="mb-8 type-h2 text-ctx-heading">{g.sections.surfaces}</h2>
        <SectionHeading
          eyebrow={s.eyebrow}
          title={
            <>
              {s.heading.replace(s.accentWord, "")}
              <Accent>{s.accentWord}</Accent>
            </>
          }
          lead={s.lead}
        />
      </Section>
      <WaveDivider from="dark" to="ivory" shape={1} />
      <Section variant="ivory" size="compact">
        <SectionHeading eyebrow={s.eyebrow} title={s.ivorySection} lead={s.body} />
      </Section>
      <WaveDivider from="ivory" to="indigo" shape={2} flip />
      <Section variant="indigo" size="compact" noise>
        <SectionHeading eyebrow={s.eyebrow} title={s.indigoSection} align="center" />
      </Section>
      <WaveDivider from="indigo" to="cream" shape={3} />
      <Section
        variant="cream"
        size="compact"
        pattern="lotus"
        patternPosition="bottom-right"
      >
        <SectionHeading eyebrow={s.eyebrow} title={s.creamSection} />
      </Section>
      <Section
        variant="dark"
        gradient
        pattern="mandala"
        glow="top-left"
        size="expansive"
        background={<Particles />}
      >
        <SectionHeading
          size="display"
          as="h2"
          eyebrow={s.gradientNote}
          title={s.darkSection}
        />
      </Section>

      <Block id="cards" title={g.sections.cards} variant="cream">
        <div className="grid items-start gap-6 md:grid-cols-3">
          <ServiceCard
            title={s.pujaTitle}
            description={s.pujaDesc}
            badge={<Badge variant="glass">{s.badgeCategory}</Badge>}
            meta={<span>{s.meta}</span>}
            price={s.price}
            priceNote={s.priceNote}
            action={
              <Button size="sm" variant="primary-light">
                {s.book}
              </Button>
            }
          />
          <Card interactive className="flex flex-col gap-3">
            <h3 className="type-h3 text-ctx-heading">{s.featureTitle}</h3>
            <p className="type-body-sm text-ctx-body">{s.pujaDesc}</p>
          </Card>
          <Card variant="plain" tilt="right" className="flex flex-col gap-3">
            <h3 className="type-h3 text-ctx-heading">{s.pujaTitle}</h3>
            <p className="type-body-sm text-ctx-body">{s.pujaDesc}</p>
          </Card>
        </div>
      </Block>
      <Section variant="dark" size="compact">
        <div className="grid gap-6 md:grid-cols-[2fr_1fr]">
          <FeatureCard icon={<FlameIcon />} title={s.featureTitle}>
            {s.featureBody}
          </FeatureCard>
          <FeatureCard icon={<LandmarkIcon />} title={s.featureTitle}>
            {s.featureBody}
          </FeatureCard>
        </div>
      </Section>

      <Block id="trust" title={g.sections.trust} variant="dark">
        <TrustBar
          label={g.sections.trust}
          items={[
            { icon: <BadgeCheckIcon />, label: s.trust[0], detail: s.trustDetail },
            { icon: <ZapIcon />, label: s.trust[1], detail: s.trustDetail },
            { icon: <ShieldCheckIcon />, label: s.trust[2], detail: s.trustDetail },
          ]}
        />
        <div className="mt-12 grid gap-10 sm:grid-cols-3">
          <StatCounter value={1234} label={s.statLabel} suffix="+" locale={locale} />
          <StatCounter value={4.5} decimals={1} label={s.statLabel} locale={locale} />
          <StatCounter
            value={100}
            suffix="%"
            label={s.statLabel}
            locale={locale}
            note={s.statNote}
          />
        </div>
      </Block>
      <Section variant="cream" size="compact">
        <TrustBar
          tone="cream"
          items={[
            { icon: <BadgeCheckIcon />, label: s.trust[0] },
            { icon: <ZapIcon />, label: s.trust[1] },
            { icon: <ShieldCheckIcon />, label: s.trust[2] },
          ]}
        />
      </Section>

      <Block id="forms" title={g.sections.forms}>
        <div className="grid gap-8 md:grid-cols-2">
          <div className="space-y-6">
            <Field label={s.label} hint={s.hint} required>
              {(p) => <Input {...p} placeholder={s.placeholder} />}
            </Field>
            <Field label={s.label} error={s.error}>
              {(p) => <Input {...p} defaultValue={s.placeholder} />}
            </Field>
            <Field label={s.label}>
              {(p) => (
                <Select {...p} defaultValue="1">
                  <option value="1">{s.option[0]}</option>
                  <option value="2">{s.option[1]}</option>
                  <option value="3">{s.option[2]}</option>
                </Select>
              )}
            </Field>
            <Field label={s.otp}>
              {(p) => (
                <Input
                  {...p}
                  mono
                  inputMode="numeric"
                  maxLength={6}
                  defaultValue="482913"
                />
              )}
            </Field>
            <Field label={s.label}>
              {(p) => <Textarea {...p} placeholder={s.placeholder} />}
            </Field>
          </div>
          <Section
            variant="dark"
            size="none"
            contained={false}
            className="rounded-lg p-8"
          >
            <div className="space-y-6">
              <Field label={s.label} hint={s.hint}>
                {(p) => <Input {...p} placeholder={s.placeholder} />}
              </Field>
              <Field label={s.label} error={s.error}>
                {(p) => <Input {...p} defaultValue={s.placeholder} />}
              </Field>
              <Field label={s.label}>
                {(p) => (
                  <Select {...p} defaultValue="1">
                    <option value="1">{s.option[0]}</option>
                    <option value="2">{s.option[1]}</option>
                  </Select>
                )}
              </Field>
            </div>
          </Section>
        </div>
      </Block>

      <Block id="badges" title={g.sections.badges} variant="cream">
        <Row>
          <Badge variant="gold">{s.badgeCategory}</Badge>
          <Badge variant="saffron">{s.newLabel}</Badge>
          <Badge variant="success">
            <BadgeCheckIcon aria-hidden="true" />
            {s.verified}
          </Badge>
          <Badge variant="warning">{s.soon}</Badge>
          <Badge variant="error">{s.error}</Badge>
          <Badge variant="neutral">{s.soon}</Badge>
        </Row>
        <Row className="mt-6">
          {s.pillLabels.map((l, i) => (
            <Pill key={l} selected={i === 0}>
              {l}
            </Pill>
          ))}
          <Pill static>{s.tagStatic}</Pill>
        </Row>
        <Section
          variant="dark"
          size="none"
          contained={false}
          className="mt-8 rounded-lg p-6"
        >
          <Row>
            <Badge variant="gold">{s.badgeCategory}</Badge>
            <Badge variant="glass">{s.verified}</Badge>
            {s.pillLabels.map((l, i) => (
              <Pill key={l} selected={i === 1}>
                {l}
              </Pill>
            ))}
          </Row>
        </Section>
      </Block>

      <Block id="dividers" title={g.sections.dividers}>
        <div className="space-y-10">
          <Divider variant="lotus" />
          <Divider variant="yantra" />
          <Divider variant="wave" />
        </div>
      </Block>

      <Block id="motion" title={g.sections.motion} variant="cream">
        <Caption>{s.revealHint}</Caption>
        <RevealStagger className="grid gap-4 sm:grid-cols-4">
          {s.stagger.map((l) => (
            <Card key={l} className="min-h-24">
              <p className="type-h3 text-ctx-heading">{l}</p>
            </Card>
          ))}
        </RevealStagger>
        <Reveal className="mt-6" delay={200}>
          <Caption>{s.reducedHint}</Caption>
        </Reveal>
      </Block>

      <Block id="loading" title={g.sections.loading}>
        <div className="grid items-start gap-8 md:grid-cols-2">
          <div className="space-y-4" aria-busy="true">
            <Caption>{s.skeleton}</Caption>
            <Skeleton className="aspect-video w-full" />
            <Skeleton className="h-8 w-2/3" />
            <SkeletonText lines={3} />
          </div>
          <Section
            variant="dark"
            size="none"
            contained={false}
            className="rounded-lg p-8"
          >
            <div className="space-y-4" aria-busy="true">
              <Skeleton className="aspect-video w-full" />
              <SkeletonText lines={2} />
              <div className="pt-4">
                <MandalaSpinner label={s.spinner} className="size-14" />
              </div>
            </div>
          </Section>
        </div>
      </Block>

      <Block id="art" title={g.sections.art} variant="dark">
        <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
          {(
            [
              ["Mandala", <Mandala key="m" className="size-full text-gold" />],
              ["Yantra", <Yantra key="y" className="size-full text-gold" />],
              ["Lotus", <Lotus key="l" className="size-full text-gold" />],
              [
                "Om watermark (5%)",
                <OmWatermark key="o" className="size-full text-gold opacity-[0.05]" />,
              ],
            ] as const
          ).map(([name, el]) => (
            <figure key={name} className="m-0">
              <div className="grid aspect-square place-items-center rounded-lg border border-dark-border p-4">
                {el}
              </div>
              <figcaption className="mt-2 type-body-sm text-ctx-muted">{name}</figcaption>
            </figure>
          ))}
        </div>
        <Row className="mt-10 gap-10">
          <DiyaFlame className="h-24" />
          <Logo tone="dark" />
          <Wordmark tone="dark" />
        </Row>
        <div className="relative mt-10 h-56 overflow-hidden rounded-lg border border-dark-border bg-indigo-deep">
          <Particles />
          <GrainTexture opacity={0.04} />
          <p className="absolute bottom-4 left-4 type-body-sm text-ctx-muted">
            Particles (hero only) + GrainTexture 4%
          </p>
        </div>
        <Section
          variant="ivory"
          size="none"
          contained={false}
          className="mt-10 rounded-lg p-8"
        >
          <Logo tone="light" />
        </Section>
      </Block>

      <Block id="nav" title={g.sections.nav}>
        <Caption>{s.bottomNote}</Caption>
        <div className="relative h-24 max-w-md [transform:translateZ(0)] overflow-hidden rounded-lg border border-ctx-line">
          <BottomNav forceVisible />
        </div>
        <Container className="mt-0" />
      </Block>
    </>
  );
}
