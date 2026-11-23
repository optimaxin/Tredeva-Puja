# Trideva Puja — Design System & Guidelines

> **For**: Any Claude agent, developer, or designer building the Trideva Puja web platform.
> **Brand**: Trideva Puja by OptiMaxin Solutions
> **Tagline**: "Sacred rituals, delivered with trust."
> **Platform**: Web (Next.js 14+), responsive, mobile-first

---

## 1. Design Philosophy

### The Core Idea

Trideva Puja must feel like **stepping into a sacred space** — not browsing a marketplace. When a user opens the website, they should feel reverence, trust, and an emotional pull that says *"this is something meaningful."*

Every competitor in India's puja industry (99Pandit, ShubhPuja, VAMA, BookMyPandit) looks like a generic service-booking template. They feel like booking a plumber — transactional, cluttered, with zero spiritual atmosphere. Trideva Puja must be the **opposite**: cinematic, immersive, premium, and deeply spiritual.

### Design Principles

1. **Sacred, Not Transactional** — Every interaction should carry weight. Booking a puja is not like ordering food. The UI must reflect the significance of the act.
2. **Breathe** — Generous whitespace. One idea per viewport. No information overload. Let the design breathe like a temple courtyard.
3. **Premium by Default** — Dark-first heroes, gold accents, serif headings, cinematic photography. This is Sabyasachi meets Apple — luxury spiritual tech.
4. **Trust Through Craft** — Every pixel, every animation, every micro-interaction signals "we care." Cheap design = cheap trust. Premium design = premium trust.
5. **Mobile-First, India-First** — 85%+ of Indian users are on mobile. Design for thumb zones, low bandwidth, Hindi+English, and UPI-first payments.

---

## 2. Color Palette

### Primary Colors

| Token | Hex | Usage |
|---|---|---|
| `--color-indigo-deep` | `#0D0A2E` | Hero backgrounds, premium dark sections, navbar |
| `--color-indigo` | `#1B1464` | Secondary dark backgrounds, cards on dark |
| `--color-indigo-light` | `#2D1F8E` | Gradient endpoints, hover states on dark |
| `--color-gold` | `#C9A84C` | Primary accent — CTAs, highlights, icons, premium touches |
| `--color-saffron` | `#E8652E` | Secondary accent — badges, alerts, active states, notifications |

### Surface Colors

| Token | Hex | Usage |
|---|---|---|
| `--color-ivory` | `#FAF6EE` | Primary light background (NOT pure white) |
| `--color-cream` | `#F3EDE0` | Secondary light background, card backgrounds |
| `--color-warm-white` | `#FEFCF8` | Elevated cards on ivory background |
| `--color-dark-surface` | `#161032` | Dark mode card backgrounds |
| `--color-dark-surface-elevated` | `rgba(255,255,255,0.06)` | Elevated elements on dark backgrounds |
| `--color-dark-border` | `rgba(255,255,255,0.10)` | Subtle borders on dark surfaces |

### Text Colors

| Token | Hex | Usage |
|---|---|---|
| `--color-text-primary` | `#1A1724` | Main body text on light backgrounds |
| `--color-text-secondary` | `#4A4A5A` | Secondary text, descriptions |
| `--color-text-muted` | `#8A8599` | Captions, timestamps, helper text |
| `--color-text-on-dark` | `#EDE8DF` | Primary text on dark backgrounds |
| `--color-text-on-dark-muted` | `#9B95B0` | Secondary text on dark backgrounds |

### Semantic Colors

| Token | Hex | Usage |
|---|---|---|
| `--color-success` | `#16A34A` | Verified badges, completed states |
| `--color-warning` | `#CA8A04` | Pending states, attention needed |
| `--color-error` | `#DC2626` | Errors, destructive actions |
| `--color-info` | `#2563EB` | Informational states |

### Rules

- **NEVER use pure `#FFFFFF` or `#000000`**. Always use tinted whites (`--color-ivory`, `--color-cream`) and tinted darks (`--color-indigo-deep`, `--color-text-primary`). Pure black/white feels clinical; tinted colors feel warm and human.
- **Gold (`--color-gold`) is the signature**. Use it for primary CTAs, section accents, icons on dark, and premium indicators. It's the thread that runs through the entire Trideva ecosystem (Astro uses it, Store uses it).
- **Saffron (`--color-saffron`) is the energy**. Use it sparingly — for notification badges, active tab indicators, urgency signals, and "new" labels. It's the Hindu spiritual connection.
- **Dark sections should use indigo, never grey**. Grey feels corporate. Indigo feels mystical, spiritual, premium.
- Maintain **WCAG AA contrast** (4.5:1 for body text, 3:1 for large text). Gold on dark indigo meets this. Gold on ivory does NOT — use `--color-text-primary` for text on light backgrounds.

### Gradient Presets

```css
/* Hero gradient — the signature dark atmosphere */
--gradient-hero: linear-gradient(135deg, #0D0A2E 0%, #1B1464 50%, #2D1F8E 100%);

/* Gold shimmer — for CTAs on hover */
--gradient-gold: linear-gradient(135deg, #C9A84C 0%, #E0C068 50%, #C9A84C 100%);

/* Warm section transition — dark to light */
--gradient-dark-to-light: linear-gradient(180deg, #0D0A2E 0%, #FAF6EE 100%);

/* Saffron glow — for badges and alerts */
--gradient-saffron: linear-gradient(135deg, #E8652E 0%, #F08A5C 100%);

/* Ambient dark overlay for images */
--gradient-scrim: linear-gradient(180deg, rgba(13,10,46,0.7) 0%, rgba(13,10,46,0.3) 100%);
```

---

## 3. Typography

### Font Stack

```css
/* Headings — spiritual gravitas, luxury feel */
--font-display: 'Cormorant Garamond', Georgia, 'Times New Roman', serif;

/* Body — clean, modern, highly readable */
--font-body: 'DM Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', Arial, sans-serif;

/* Hindi/Devanagari — seamless bilingual support */
--font-hindi: 'Tiro Devanagari Sanskrit', 'Noto Sans Devanagari', sans-serif;

/* Monospace — for crypto signatures, codes, OTPs */
--font-mono: 'JetBrains Mono', 'Fira Code', monospace;
```

### Why These Fonts

- **Cormorant Garamond** is already used across tredevaastro.com and tredevastore.com. It unifies the Trideva ecosystem. It's elegant, has spiritual gravitas, and works beautifully at large sizes. This is non-negotiable — it IS the Trideva typographic identity.
- **DM Sans** is the body font used on tredevaastro.com. It's modern, clean, and pairs perfectly with Cormorant Garamond. Excellent legibility on mobile.
- **Tiro Devanagari Sanskrit** is already used on tredevastore.com for Hindi text. It has a refined, traditional feel that matches the premium positioning.
- **JetBrains Mono** is used on tredevastore.com for crypto-signing displays. Use it for OTP fields, verification codes, and crypto signature badges.

### Type Scale

| Level | Size (desktop) | Size (mobile) | Weight | Line-height | Font | Usage |
|---|---|---|---|---|---|---|
| Display | 80px | 48px | 700 | 1.05 | Display | Hero headlines only |
| H1 | 64px | 40px | 700 | 1.1 | Display | Page titles |
| H2 | 48px | 32px | 600 | 1.15 | Display | Section headings |
| H3 | 32px | 24px | 600 | 1.2 | Body | Card titles, subsections |
| Body Large | 24px | 20px | 400 | 1.5 | Body | Lead paragraphs, descriptions |
| Body | 18px | 16px | 400 | 1.6 | Body | Default body text |
| Body Small | 16px | 14px | 400 | 1.5 | Body | Captions, helper text |
| Label | 14px | 12px | 500 | 1.4 | Body | Form labels, metadata |
| Eyebrow | 14px | 12px | 600 | 1.4 | Body | Section labels, uppercase with letter-spacing |

### Typography Rules

- **Headings are always Cormorant Garamond**. No exceptions. Even in components, modals, and drawers. It's the brand's voice.
- **Body text is always DM Sans**. Never put body text in a serif. The serif headings + sans body pairing is fundamental.
- **Minimum font size is 14px** on mobile, 16px on desktop for body text. Nothing smaller, ever.
- **Eyebrow labels** use: `font-size: 14px; font-weight: 600; letter-spacing: 3px; text-transform: uppercase; color: var(--color-saffron);` — this is the "BOOK NOW" or "FEATURED PUJA" treatment.
- **Numbers and figures** use Cormorant Garamond at large sizes (48px+) for visual impact. Stats, prices, and metrics should be typographically dramatic.
- **Hindi text** uses `--font-hindi` and must be tested for alignment with the English layout. Never smaller than 16px. Hindi and English should feel equally premium — not an afterthought.
- Use **typographic punctuation**: `'` (curly quotes), `—` (em dash), `…` (ellipsis). Never straight quotes in user-facing text.

---

## 4. Spacing & Layout

### Spacing Scale

```css
--space-2: 2px;
--space-4: 4px;
--space-8: 8px;
--space-12: 12px;
--space-16: 16px;
--space-20: 20px;
--space-24: 24px;
--space-32: 32px;
--space-40: 40px;
--space-48: 48px;
--space-64: 64px;
--space-80: 80px;
--space-96: 96px;
--space-120: 120px;
--space-160: 160px;
```

### Grid System

```css
/* Desktop (1440px design, max-width 1200px content) */
--grid-columns: 12;
--grid-gutter: 24px;
--grid-margin: 120px; /* generous — the site must breathe */

/* Tablet (768px–1024px) */
--grid-columns: 8;
--grid-gutter: 20px;
--grid-margin: 40px;

/* Mobile (< 768px) */
--grid-columns: 4;
--grid-gutter: 16px;
--grid-margin: 20px;
```

### Section Spacing

- **Between major sections**: 120px desktop, 80px mobile
- **Between sub-sections**: 64px desktop, 48px mobile
- **Between cards in a row**: 24px desktop, 16px mobile
- **Card internal padding**: 32px desktop, 24px mobile

### Rules

- **Maximum content width is 1200px**, centered. Hero sections can be full-bleed, but text content stays within 1200px.
- **One idea per viewport** on desktop. Users should not need to process multiple concepts at once. Each section is a full or near-full viewport.
- **60% of the viewport should be breathing room** (whitespace + background). If a section feels packed, it needs more space — not more content.
- **Never stack more than 4 cards in a row** on desktop. 3 is the sweet spot. Mobile goes to 1 column.
- **Text blocks should never exceed 680px wide** (about 65–75 characters per line). This is the optimal reading width. Use `max-width: 680px` on paragraph blocks.

---

## 5. Component Library

### 5.1 Navigation Bar

```
Structure:
┌─────────────────────────────────────────────────────────┐
│  [Logo]     Home  Pujas  Temples  About  |  🌐 HI/EN  │
│                                           [Book Now ▶]  │
└─────────────────────────────────────────────────────────┘
```

**Specs:**
- **Height**: 72px desktop, 64px mobile
- **Background**: `--color-indigo-deep` with `backdrop-filter: blur(20px)` and `background: rgba(13,10,46,0.85)` — frosted glass effect that becomes solid on scroll
- **Position**: Fixed top, z-index 1000
- **Logo**: Trideva wordmark in gold, 28px height
- **Nav links**: DM Sans, 16px, weight 500, `--color-text-on-dark`. Hover: `--color-gold` with 200ms ease transition
- **CTA button**: "Book Now" pill — `background: var(--color-gold); color: var(--color-indigo-deep); padding: 10px 28px; border-radius: 100px; font-weight: 600;`
- **Language toggle**: Small pill showing "HI" or "EN", toggles between Hindi and English
- **Mobile**: Hamburger icon (3 lines, animated to X on open). Full-screen overlay menu with centered links at 24px.
- **On scroll (past 100px)**: Add `box-shadow: 0 1px 0 rgba(255,255,255,0.06)` bottom border and increase background opacity to 0.95

### 5.2 Hero Section

The hero is the **most important element** on the site. It sets the entire emotional tone. It must feel cinematic and sacred.

```
Structure (Desktop):
┌──────────────────────────────────────────────────────────┐
│                                                          │
│  ░░░░░░░░░ Background: dark gradient + subtle            │
│  ░░░░░░░░░ sacred geometry pattern at 5% opacity         │
│                                                          │
│          [Eyebrow: "INDIA'S FIRST QUICK-COMMERCE         │
│           PLATFORM FOR RELIGIOUS SERVICES"]              │
│                                                          │
│          Sacred Rituals,                                 │
│          Delivered With Trust.          ← Display 80px   │
│                                                          │
│          Verified pandits • Branded samagri •             │
│          At your doorstep in 2 hours      ← Body 24px   │
│                                                          │
│          [████ Book a Puja ████]  [Learn More →]         │
│                     ↑ Gold pill CTA                      │
│                                                          │
│  ┌──────────────────────────────────────────────────┐    │
│  │ ✓ 500+ Verified  │ ⚡ 2-Hour    │ 🔒 Secure    │    │
│  │   Pandits         │   Delivery   │   Payments   │    │
│  └──────────────────────────────────────────────────┘    │
│         ↑ Trust bar — frosted glass panel                │
│                                                          │
└──────────────────────────────────────────────────────────┘
```

**Specs:**
- **Height**: 100vh (full viewport) on desktop, min 600px on mobile
- **Background**: `--gradient-hero` with a subtle sacred geometry SVG pattern overlaid at 4–6% opacity. The pattern should be a mandala or yantra — geometric, not illustrated.
- **Ambient animation**: Subtle floating particles (like firefly dots or diya sparks) using CSS keyframes. Very slow (20–30s loop), very subtle (opacity 0.15–0.3). Never distracting.
- **Headline**: Cormorant Garamond, 80px, weight 700, white. Can have one word in gold for emphasis.
- **Subheadline**: DM Sans, 24px, `--color-text-on-dark-muted`, max-width 600px
- **Primary CTA**: Gold pill button (see Buttons below)
- **Secondary CTA**: Text link with arrow, `--color-text-on-dark`, underline on hover
- **Trust bar**: Frosted glass panel (`backdrop-filter: blur(16px); background: rgba(255,255,255,0.06); border: 1px solid rgba(255,255,255,0.10); border-radius: 16px; padding: 20px 32px`). Contains 3 trust points with icons.
- **Scroll indicator**: Subtle bouncing chevron at bottom, `--color-gold`, fades out when user scrolls

### 5.3 Buttons

#### Primary Button (Gold)
```css
.btn-primary {
  background: var(--color-gold);
  color: var(--color-indigo-deep);
  font-family: var(--font-body);
  font-size: 18px;
  font-weight: 600;
  padding: 16px 40px;
  border-radius: 100px;
  border: none;
  cursor: pointer;
  transition: all 300ms cubic-bezier(0.4, 0, 0.2, 1);
  box-shadow: 0 4px 24px rgba(201, 168, 76, 0.25);
}

.btn-primary:hover {
  background: linear-gradient(135deg, #C9A84C, #E0C068, #C9A84C);
  box-shadow: 0 8px 32px rgba(201, 168, 76, 0.35);
  transform: translateY(-2px);
}

.btn-primary:active {
  transform: translateY(0);
  box-shadow: 0 2px 16px rgba(201, 168, 76, 0.2);
}
```

#### Secondary Button (Outline)
```css
.btn-secondary {
  background: transparent;
  color: var(--color-gold);
  border: 2px solid var(--color-gold);
  font-family: var(--font-body);
  font-size: 18px;
  font-weight: 500;
  padding: 14px 38px;
  border-radius: 100px;
  cursor: pointer;
  transition: all 300ms cubic-bezier(0.4, 0, 0.2, 1);
}

.btn-secondary:hover {
  background: rgba(201, 168, 76, 0.08);
  border-color: #E0C068;
}
```

#### On Light Background
```css
.btn-primary-light {
  background: var(--color-indigo);
  color: #FFFFFF;
  /* Same sizing as primary */
}

.btn-secondary-light {
  background: transparent;
  color: var(--color-indigo);
  border: 2px solid var(--color-indigo);
}
```

### 5.4 Cards

#### Service Card (Puja Booking)
```
┌────────────────────────────────┐
│  [Image: ceremony photo]       │  ← 16:9, object-fit: cover
│  with scrim gradient overlay   │     border-radius: 16px 16px 0 0
├────────────────────────────────┤
│  Satyanarayan Puja             │  ← H3, 24px, Cormorant Garamond
│  2-hour ceremony for           │  ← Body, 16px, secondary text
│  prosperity and blessings      │
│                                │
│  ⏱ 2 hours  ·  ⭐ 4.9 (342)   │  ← Small, muted text
│                                │
│  ₹2,499        [Book Now →]   │  ← Price in gold, CTA button
│  incl. samagri                 │  ← Small muted text
└────────────────────────────────┘
```

**Specs:**
- **Border-radius**: 16px
- **Background**: `--color-warm-white`
- **Border**: `1px solid rgba(26,23,36,0.06)` (barely visible, adds definition)
- **Shadow**: `0 2px 12px rgba(26,23,36,0.04)` (resting), `0 8px 32px rgba(26,23,36,0.08)` (hover)
- **Hover**: `transform: translateY(-4px)` with 300ms ease
- **Padding**: 24px (text area)
- **Image**: 16:9 aspect ratio, `object-fit: cover`, with a subtle gradient scrim at the bottom for the category badge
- **Price**: Cormorant Garamond, 28px, weight 700, gold

#### Pandit Profile Card
```
┌────────────────────────────────┐
│  ┌────┐                       │
│  │ 📷 │  Pandit Ramesh Sharma │  ← Photo circle 64px + name
│  └────┘  ✓ Verified · 8 yrs  │  ← Green verified badge
│                                │
│  Specializations:              │
│  [Satyanarayan] [Griha Pravesh]│  ← Pill tags
│  [Vivah] [Mundan]              │
│                                │
│  ⭐ 4.9  ·  342 pujas done    │
│  Hindi, Sanskrit, English      │
│                                │
│  [View Profile →]              │
└────────────────────────────────┘
```

#### Feature Card (Dark Background)
```css
.feature-card-dark {
  background: rgba(255, 255, 255, 0.06);
  border: 1px solid rgba(255, 255, 255, 0.10);
  border-radius: 16px;
  padding: 40px;
  backdrop-filter: blur(8px);
  transition: all 300ms ease;
}

.feature-card-dark:hover {
  background: rgba(255, 255, 255, 0.09);
  border-color: rgba(201, 168, 76, 0.3);
  transform: translateY(-4px);
}
```

### 5.5 Trust & Social Proof Elements

#### Live Booking Ticker
A subtle, slow-scrolling or fading ticker that shows real-time activity:
```
"Priya from Mumbai just booked a Satyanarayan Puja"  (fades in/out every 5s)
```
- Position: Fixed bottom-left or inline in a section
- Style: Small glass panel with avatar dot, 14px text, `--color-text-on-dark-muted`
- Animation: Fade-in-up → hold 4s → fade-out-up, staggered

#### Trust Badge Row
```
┌──────────────────────────────────────────────────────┐
│  ✓ Verified     ⚡ 2-Hour      🔒 Secure    🛡 Anti- │
│    Pandits        Delivery       Payments     Cheat   │
└──────────────────────────────────────────────────────┘
```
- Background: `--color-cream` on light sections, frosted glass on dark
- Icons: Use `<x-icon>` or simple SVG icons in gold
- Text: 16px, weight 500, `--color-text-secondary`

#### Stats Counter Section
```
┌────────────────────────────────────────────────────┐
│                                                    │
│    500+          50+          4.9★        100%      │
│  Verified      Temple       Average    Pass-Through │
│  Pandits     Partnerships    Rating      Chadawa    │
│                                                    │
└────────────────────────────────────────────────────┘
```
- Numbers: Cormorant Garamond, 72px, weight 700, gold
- Labels: DM Sans, 18px, muted text
- Animation: Count-up animation on scroll-into-view (use Intersection Observer)
- Background: Dark indigo section for maximum number impact

### 5.6 Form Elements

#### Text Input
```css
.input {
  background: var(--color-warm-white);
  border: 1.5px solid rgba(26, 23, 36, 0.12);
  border-radius: 12px;
  padding: 16px 20px;
  font-family: var(--font-body);
  font-size: 16px;
  color: var(--color-text-primary);
  transition: all 200ms ease;
  width: 100%;
}

.input:focus {
  outline: none;
  border-color: var(--color-gold);
  box-shadow: 0 0 0 4px rgba(201, 168, 76, 0.12);
}

.input::placeholder {
  color: var(--color-text-muted);
}
```

#### Select / Dropdown
- Same border treatment as text input
- Custom chevron icon in gold
- Dropdown panel: white card with subtle shadow, 8px border-radius, max-height 320px with scroll

#### Date/Time Picker
- Styled calendar grid with gold highlights for selected date
- Available slots shown as pill buttons

### 5.7 Footer

```
┌──────────────────────────────────────────────────────────┐
│  Background: --color-indigo-deep                         │
│                                                          │
│  [Trideva Logo]        Services    Company    Legal      │
│                        Offline     About      Terms      │
│  Sacred rituals,       Live Video  Careers    Privacy    │
│  delivered with        Recorded    Blog       Refunds    │
│  trust.                Chadawa     Press                 │
│                        Temples     Contact               │
│                                                          │
│  ┌──────────────────────────────────────────────┐        │
│  │  📱 Get the App    [App Store] [Play Store]  │        │
│  └──────────────────────────────────────────────┘        │
│                                                          │
│  ─────────────────────────────────────────────────       │
│  © 2026 OptiMaxin Solutions  ·  Made with 🙏 in India  │
│  [Twitter] [Instagram] [YouTube] [LinkedIn]              │
└──────────────────────────────────────────────────────────┘
```

- Link text: 16px, `--color-text-on-dark-muted`, hover → `--color-gold`
- Section headings: 14px, weight 600, uppercase, letter-spacing 2px, gold
- Divider: `1px solid rgba(255,255,255,0.08)`

---

## 6. Imagery & Visual Language

### Photography Style

- **Ceremony photographs**: Warm-toned, professionally lit, cinematic. Think editorial/documentary style — not stock photography. Shallow depth-of-field on rituals, warm golden-hour lighting, candid moments of devotion.
- **Samagri/product shots**: Clean, luxury product photography on neutral backgrounds. Think Aesop or Le Labo — not Amazon product shots. Each item should feel precious and authentic.
- **Temple architecture**: Wide, dramatic shots of temple exteriors and interiors. Use as full-bleed backgrounds with scrim overlays for text sections.
- **People**: Real, diverse Indian faces. Never generic stock models. Show genuine devotion, family moments, and pandits in action.

### Image Treatment

```css
/* Full-bleed background image with scrim */
.bg-image-scrim {
  position: relative;
}
.bg-image-scrim::after {
  content: '';
  position: absolute;
  inset: 0;
  background: linear-gradient(
    180deg,
    rgba(13, 10, 46, 0.75) 0%,
    rgba(13, 10, 46, 0.4) 50%,
    rgba(13, 10, 46, 0.8) 100%
  );
}

/* Image with rounded corners and subtle shadow */
.img-card {
  border-radius: 16px;
  overflow: hidden;
  box-shadow: 0 4px 24px rgba(26, 23, 36, 0.08);
}
```

### Sacred Geometry Patterns

Use subtle geometric patterns as background textures at **4–6% opacity**. These create an ambient spiritual atmosphere without being distracting.

Patterns to use:
- **Mandala**: Concentric circular geometry — for hero backgrounds
- **Yantra**: Triangular sacred geometry — for section dividers
- **Lotus motif**: Simplified lotus outline — for borders and separators
- **Om symbol**: Stylized, geometric — ONLY as a subtle watermark, never prominent

Implementation: Create these as SVG files. Apply as `background-image` with `opacity: 0.04–0.06`. Never use clipart-style illustrations.

### Iconography

- **Style**: Line icons, 2px stroke, rounded caps and joins
- **Size**: 24px default, 32px in feature cards, 48px in hero trust bar
- **Color**: `--color-gold` on dark backgrounds, `--color-indigo` on light backgrounds
- **Library**: Use Lucide icons as the base, customize key spiritual icons (diya, bell, lotus, kalash, om)

---

## 7. Motion & Animation

### Principles

- **Subtle, not showy**. Animations should feel like natural movement — breath, flow, emergence. Never bouncy, flashy, or attention-grabbing.
- **Performance first**. Only animate `transform` and `opacity`. Never animate layout properties (`width`, `height`, `margin`, `padding`).
- **Respect reduced motion**. All animations must be wrapped in `@media (prefers-reduced-motion: no-preference)`.

### Scroll Animations

```css
/* Fade-up reveal — the standard entrance animation */
@keyframes fadeUp {
  from {
    opacity: 0;
    transform: translateY(24px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

.reveal {
  opacity: 0;
}

.reveal.visible {
  animation: fadeUp 600ms cubic-bezier(0.16, 1, 0.3, 1) forwards;
}

/* Stagger children: add --delay custom property */
.reveal-stagger > .reveal.visible {
  animation-delay: calc(var(--i, 0) * 100ms);
}
```

Use Intersection Observer to trigger `.visible` when elements enter the viewport (threshold: 0.15).

### Micro-Interactions

```css
/* Gold shimmer on CTA hover */
@keyframes goldShimmer {
  0% { background-position: -200% center; }
  100% { background-position: 200% center; }
}

.btn-primary:hover {
  background: linear-gradient(
    90deg,
    #C9A84C 0%,
    #E8D88C 25%,
    #C9A84C 50%,
    #E8D88C 75%,
    #C9A84C 100%
  );
  background-size: 200% auto;
  animation: goldShimmer 2s ease infinite;
}

/* Card lift on hover */
.card:hover {
  transform: translateY(-4px);
  box-shadow: 0 12px 40px rgba(26, 23, 36, 0.1);
  transition: all 300ms cubic-bezier(0.4, 0, 0.2, 1);
}

/* Subtle breathing glow for active/live elements */
@keyframes breathe {
  0%, 100% { box-shadow: 0 0 0 0 rgba(201, 168, 76, 0); }
  50% { box-shadow: 0 0 0 8px rgba(201, 168, 76, 0.1); }
}

.live-indicator {
  animation: breathe 3s ease-in-out infinite;
}
```

### Ambient Particles (Hero Only)

Floating particle dots that create a diya-spark / firefly atmosphere in the hero section:

```css
/* Each particle is a small radial gradient dot */
.particle {
  position: absolute;
  width: 4px;
  height: 4px;
  background: radial-gradient(circle, rgba(201,168,76,0.6) 0%, transparent 70%);
  border-radius: 50%;
  animation: float var(--duration, 20s) ease-in-out infinite;
  opacity: 0.2;
}

@keyframes float {
  0%, 100% { transform: translate(0, 0); }
  25% { transform: translate(var(--dx, 30px), var(--dy, -40px)); }
  50% { transform: translate(var(--dx2, -20px), var(--dy2, -80px)); }
  75% { transform: translate(var(--dx3, 40px), var(--dy3, -30px)); }
}
```

- Use 15–25 particles in the hero section
- Randomize `--duration` (15–30s), position, and drift values
- Maximum opacity 0.3 — they should be barely perceptible
- Do NOT use particles on any other section — hero only

### Page Transitions

For Next.js route transitions, use a brief fade (200ms) or a smooth slide-up. Never use hard cuts.

### Loading States

- **Skeleton screens**: Use animated gradient shimmer (similar to Facebook/LinkedIn loading states) with the `--color-cream` and `--color-ivory` colors
- **Puja booking confirmation**: Animated golden mandala spinner (SVG, 2s rotation)
- **Page load**: Subtle fade-in of content, staggered by section

---

## 8. Page Templates

### 8.1 Homepage Structure

```
1. Navigation Bar (fixed)
2. Hero Section (100vh) — dark, cinematic, one CTA
3. Trust Bar — "Why Trideva Puja" — 3 pillars with icons
4. Service Categories (ivory bg) — 5 pillar cards in a grid
5. How It Works (dark bg) — 3 steps: Book → We Arrive → Sacred Ritual
6. Featured Pujas (ivory bg) — Carousel of puja service cards
7. Stats Counter (dark bg) — Key numbers with count-up
8. Testimonials (ivory bg) — Video testimonial cards
9. Temple Partners (dark bg) — Logo grid of partner temples
10. App Download CTA (gradient bg) — Phone mockup + download links
11. Footer (dark)
```

**Key rule**: Alternate between dark and light sections. Never have two light or two dark sections back-to-back. This creates a natural visual rhythm — like breathing.

### 8.2 Puja Detail Page

```
1. Navigation Bar
2. Hero — Full-bleed ceremony photo with scrim + puja name + price + Book CTA
3. Overview — What this puja is, its significance, benefits (ivory bg)
4. What's Included — Samagri list, pandit details, duration (cards)
5. How It Works — Step-by-step booking flow
6. Pandit Profiles — Available pandits for this puja
7. Reviews — Star ratings + written reviews + video testimonials
8. Similar Pujas — Related puja cards
9. Sticky Bottom Bar (mobile) — Price + "Book Now" CTA
```

### 8.3 Booking Flow

```
Step 1: Select Date & Time — Calendar + available slots
Step 2: Choose Pandit (optional) — Pandit cards with match score
Step 3: Samagri Selection — Included kit + upgrade options
Step 4: Address & Notes — Delivery address + special instructions
Step 5: Payment — UPI-first, with Razorpay integration
Step 6: Confirmation — Animated success + booking details + pandit assignment
```

**Booking flow rules:**
- Progress indicator at top (step dots with gold fill)
- One step per page — no multi-section forms
- Each step fits in one viewport without scrolling
- Primary CTA always at the bottom of the step ("Continue" / "Book & Pay")
- Back button always available, never destructive

---

## 9. Mobile-Specific Patterns

### Bottom Navigation Bar

```
┌──────────────────────────────────────┐
│  🏠 Home   🕉 Pujas   🛕 Temples    │
│            📋 Bookings  👤 Profile   │
└──────────────────────────────────────┘
```

- Height: 64px + safe area padding
- Background: `--color-indigo-deep` with blur
- Active icon: Gold, with subtle glow dot under it
- Inactive: `--color-text-on-dark-muted`

### Mobile Hero

- Full viewport height minus nav bar (100dvh)
- Headline: 40px max (never larger on mobile — it needs to fit in 2–3 lines)
- CTA: Full width, 56px height (thumb-friendly)
- Trust bar: Horizontal scroll if needed

### Sticky Bottom CTA Bar

On product/puja detail pages on mobile:
```
┌──────────────────────────────────────┐
│  ₹2,499                [Book Now]   │
│  incl. samagri                       │
└──────────────────────────────────────┘
```
- Background: white with top border and subtle shadow
- Height: 72px + safe area
- Price: Cormorant Garamond, 28px, bold
- CTA: Gold pill, 48px height

### Touch Targets

- **Minimum touch target**: 44px × 44px (Apple HIG standard)
- **Recommended**: 48px × 48px for primary actions
- **Spacing between touch targets**: Minimum 8px

### Performance Rules

- **First Contentful Paint**: Under 1.5s on 4G
- **Images**: Use `<Image>` from Next.js with WebP/AVIF, blur placeholder
- **Fonts**: Preload Cormorant Garamond (woff2) and DM Sans (woff2). Use `font-display: swap`
- **Above-the-fold**: No JavaScript-dependent content. Hero should render with pure HTML/CSS.
- **Skeleton screens**: Show immediately on page load, replace with content as it arrives

---

## 10. Dark Mode (Optional Enhancement)

The site already uses dark sections extensively. A full dark mode toggle is a nice-to-have:

- Light mode: Ivory backgrounds with dark text sections as designed
- Dark mode: ALL sections become dark indigo-based
- Toggle: Sun/moon icon in navbar, persisted in localStorage

```css
/* Dark mode overrides */
@media (prefers-color-scheme: dark) {
  :root {
    --color-bg-primary: var(--color-indigo-deep);
    --color-bg-secondary: var(--color-dark-surface);
    --color-text-primary: var(--color-text-on-dark);
    --color-text-secondary: var(--color-text-on-dark-muted);
    --color-card-bg: rgba(255,255,255,0.06);
    --color-card-border: rgba(255,255,255,0.10);
  }
}
```

---

## 11. Competitive Differentiation Checklist

Before shipping any page, verify against this checklist. If any answer is "no," the page is not ready.

| Check | Why It Matters |
|---|---|
| Does it feel like a **sacred space**, not a marketplace? | Every competitor feels transactional. We feel spiritual. |
| Is there **more whitespace than content** (60/40 rule)? | Competitors cram. We breathe. |
| Does the hero create an **emotional reaction** in 2 seconds? | Competitors show search bars. We show a vision. |
| Are headings in **Cormorant Garamond** (serif)? | Competitors use generic sans-serif. We have typographic identity. |
| Is gold (`#C9A84C`) used as the **primary accent**? | Gold = premium. Orange alone = generic puja site. |
| Does the dark section use **indigo, not grey**? | Grey = corporate. Indigo = spiritual luxury. |
| Are images **cinematic, not stock**? | Bad photography destroys trust instantly. |
| Does the page have **ambient motion** (hero particles, scroll reveals)? | Static = dead. Subtle motion = alive. |
| Is every font **≥ 14px** on mobile? | Small text = amateur. Readable text = trustworthy. |
| Does the **mobile sticky CTA** exist on booking pages? | Missing CTA = lost conversion. |
| Is the **trust bar** visible above the fold? | Trust signals in the first viewport are non-negotiable. |
| Does Hindi text look **equally premium** as English? | Hindi as an afterthought = insulting to your users. |

---

## 12. Avoiding the "AI-Generated" Look

This is critical. The current Trideva websites look AI-generated because they follow predictable patterns. Here is exactly what makes a website look AI-made and how to avoid each one:

### Signs of AI-Generated Design (Avoid ALL of These)

**1. Perfectly symmetrical everything**
- AI-made: Every card is exactly the same height, every section is perfectly centered, every grid is perfectly even.
- Human-designed: Intentional asymmetry. A hero section where the headline is left-aligned and the image bleeds off the right edge. A testimonial section where one quote is large and two are small beside it. A feature section where one card is 2x the width of the others because it's the most important.
- **Rule: At least 40% of sections must have an asymmetric or unexpected layout.**

**2. Generic gradient backgrounds**
- AI-made: `linear-gradient(135deg, #color1, #color2)` on the hero. Every dark section has the same smooth gradient.
- Human-designed: Textured backgrounds — a subtle noise grain overlay at 3–4% opacity, a photographic backdrop with a scrim, or a solid color with a single accent element (a large blurred gold circle in one corner at 8% opacity). Gradients are used sparingly and always combined with texture.
- **Rule: Never use a bare gradient as a section background. Always layer with texture, photography, or geometric elements.**

```css
/* Add subtle noise texture to dark sections */
.section-dark::before {
  content: '';
  position: absolute;
  inset: 0;
  background-image: url("data:image/svg+xml,%3Csvg viewBox='0 0 256 256' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='noise'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='4' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23noise)' opacity='0.03'/%3E%3C/svg%3E");
  pointer-events: none;
  z-index: 1;
}
```

**3. Predictable hero headline formulas**
- AI-made: "Discover the [Adjective] Way to [Verb]" or "Your [Noun], Reimagined" or "Transforming [X] with [Y]"
- Human-designed: Specific, opinionated, memorable. Not a template — a statement that only Trideva Puja would say. Example: "Your home is a temple. We bring the ceremony." or simply "पूजा, आपके द्वार।"
- **Rule: Headlines must NOT follow any formula. They should be short (under 8 words), specific to Trideva, and sound like a human founder wrote them. Use Hindi when it hits harder.**

**4. Uniform card grids with identical content length**
- AI-made: 3 cards in a row, each with an icon, 2-line title, and 3-line description. All exactly the same height.
- Human-designed: Mixed media — one card has a large image, another has a big number, a third has a quote. Cards vary in emphasis. The most important thing is visually largest.
- **Rule: Never have more than 3 cards that look identical in a row. Break the pattern — make one bigger, make one a different color, give one an image while others have text.**

**5. Stock-looking hero sections**
- AI-made: Big centered headline → subheadline → two buttons → trust badges. Every time, exactly this order.
- Human-designed: Break the formula. Put the trust bar ABOVE the headline. Put the CTA in a sidebar panel, not centered under text. Use a split layout (text left, visual right) instead of centered. Use a full-screen video background. Put a mini booking form right in the hero instead of a CTA button.
- **Rule: The hero MUST have at least one unexpected element — a mini booking widget, a live counter, an embedded video, a rotating testimonial, or a visual that isn't just a background.**

**6. Perfect, clean, over-polished everything**
- AI-made: Every corner is rounded, every shadow is soft, every element is perfectly spaced. It looks like a Figma template.
- Human-designed: Strategic "imperfection" — a hand-drawn divider between sections, a slightly rotated card in a grid, a testimonial in a handwritten-style font, a rough-edge photo frame, one element that breaks the grid intentionally.
- **Rule: Include at least 2–3 "craft touches" per page — elements that feel hand-made rather than generated.**

**Craft touches to implement:**
- Section dividers using a hand-drawn or organic wave/lotus SVG instead of a straight line
- One testimonial displayed in a slightly tilted card (2–3 degree rotation)
- A "handwritten" annotation near a key stat (using a script font like Caveat for one small note)
- Photo frames that aren't all the same border-radius — some circular, some rounded-rect, some with a subtle border offset
- A decorative element (a small rangoli or lotus SVG) placed at an unexpected spot — say, next to the footer copyright

**7. Generic icon usage**
- AI-made: Every feature has a matching line icon from the same icon set, perfectly sized and colored.
- Human-designed: Mix icon types. Use a few key custom illustrations or SVG graphics for the most important features (puja kit illustration, temple silhouette, diya flame). Use simple line icons only for secondary items. Consider using traditional Indian motifs instead of generic tech icons.
- **Rule: The top 3 features get custom SVG illustrations, not generic icons.**

**8. Predictable page rhythm**
- AI-made: Light section → Dark section → Light section → Dark section. Every section is the same height.
- Human-designed: Vary section heights dramatically. A tall hero (100vh) → a short trust bar (200px) → a medium feature section (600px) → a very tall showcase section with a sticky scroll element (150vh) → a compact CTA section (300px). The rhythm should feel musical — not metronomic.
- **Rule: Consecutive sections must vary in height by at least 30%. Include at least one "compact" section (under 300px) and one "expansive" section (over 100vh) per page.**

### Implementation: How to Check for AI Look

Before shipping, have someone screenshot the page and ask: "Could this be a free Framer/Wix template?" If the answer is "maybe," it needs more craft. The page should feel like it was designed by a specific human with specific opinions — not generated by an algorithm.

A quick test: **Cover the logo. Can you tell it's Trideva Puja?** If the design is so generic that it could be any brand, it fails. The indigo + gold palette, Cormorant Garamond headings, sacred geometry textures, and specific Indian cultural elements should make Trideva Puja unmistakable even without the logo.

---

## 13. What NOT to Do

These are the specific mistakes every competitor makes. Trideva Puja must avoid all of them:

1. **NO WordPress/template look** — Custom components everywhere. No generic carousels, no default Bootstrap grids.
2. **NO pure white (#FFF) backgrounds** — Always use warm tinted whites. Pure white feels clinical.
3. **NO information overload** — No mega-menus with 50+ items. No SEO-stuffed footers with 80 city links. No walls of text.
4. **NO amateur photography** — Better to have no image than a blurry, badly-lit ceremony photo.
5. **NO generic orange-only palette** — Every puja site uses orange. We use gold + indigo + saffron-as-accent.
6. **NO small text** — Nothing below 14px on mobile, 16px body on desktop.
7. **NO text on images without scrim** — Always protect text with a gradient overlay or frosted panel.
8. **NO bouncy/flashy animations** — We are sacred, not playful. Subtle, slow, breathing motion only.
9. **NO hamburger menu as first resort** — Show key navigation links on tablet+. Hamburger is mobile-only.
10. **NO popup modals for marketing** — No "Subscribe to newsletter" modals. No "Download our app" interruptions. Trust is earned, not demanded.

---

## 14. Example: Hero Section That Doesn't Look AI-Generated

Here's a concrete example of a hero section that breaks the AI formula:

```
Instead of this (AI look):
┌─────────────────────────────────────────┐
│          [centered icon/logo]           │
│                                         │
│     Discover Sacred Rituals With        │
│     Technology And Trust                │
│                                         │
│     We bring verified pandits and       │
│     premium samagri to your doorstep    │
│                                         │
│     [Get Started]  [Learn More]         │
│                                         │
│     ✓ 500+ Pandits  ✓ Secure           │
└─────────────────────────────────────────┘

Do this instead (human-designed):
┌─────────────────────────────────────────┐
│                                         │
│  पूजा, आपके द्वार।     ┌────────────┐ │
│                          │  QUICK     │ │
│  Your home is a temple.  │  BOOKING   │ │
│  We bring the ceremony.  │            │ │
│                          │  Date      │ │
│  "Booked Satyanarayan    │  Puja Type │ │
│  Puja yesterday.         │  City      │ │
│  Pandit ji arrived in    │            │ │
│  90 minutes. Beautiful." │  [Book ->] │ │
│  -- Priya, Mumbai        └────────────┘ │
│                                         │
│  ┌─ 12,847 pujas completed ───────────┐ │
│  │  this month. Yours is next.        │ │
│  └────────────────────────────────────┘ │
└─────────────────────────────────────────┘
```

What makes the second version human-designed:

1. **Asymmetric split layout** -- text left, booking widget right (not centered everything)
2. **Hindi headline first** -- confident, specific, memorable (not a generic English formula)
3. **Real testimonial IN the hero** -- social proof where it matters most
4. **Mini booking form** -- functional, not just a CTA button (lets users act immediately)
5. **Live counter** -- "12,847 pujas this month" (dynamic, real, not a static trust badge)
6. **Irregular placement** -- the quote is left-aligned, the form is a floating card, the counter is at the bottom in a subtle bar
7. **No generic subheadline** -- just two short sentences that say exactly what Trideva is

---

## 15. Quick Reference — CSS Custom Properties

```css
:root {
  /* Colors */
  --color-indigo-deep: #0D0A2E;
  --color-indigo: #1B1464;
  --color-indigo-light: #2D1F8E;
  --color-gold: #C9A84C;
  --color-saffron: #E8652E;
  --color-ivory: #FAF6EE;
  --color-cream: #F3EDE0;
  --color-warm-white: #FEFCF8;
  --color-dark-surface: #161032;
  --color-text-primary: #1A1724;
  --color-text-secondary: #4A4A5A;
  --color-text-muted: #8A8599;
  --color-text-on-dark: #EDE8DF;
  --color-text-on-dark-muted: #9B95B0;
  --color-success: #16A34A;
  --color-warning: #CA8A04;
  --color-error: #DC2626;

  /* Typography */
  --font-display: 'Cormorant Garamond', Georgia, serif;
  --font-body: 'DM Sans', -apple-system, BlinkMacSystemFont, sans-serif;
  --font-hindi: 'Tiro Devanagari Sanskrit', 'Noto Sans Devanagari', sans-serif;
  --font-mono: 'JetBrains Mono', monospace;

  /* Spacing */
  --radius-sm: 8px;
  --radius-md: 12px;
  --radius-lg: 16px;
  --radius-xl: 24px;
  --radius-pill: 100px;

  /* Shadows */
  --shadow-sm: 0 2px 8px rgba(26, 23, 36, 0.04);
  --shadow-md: 0 4px 24px rgba(26, 23, 36, 0.06);
  --shadow-lg: 0 12px 40px rgba(26, 23, 36, 0.1);
  --shadow-gold: 0 4px 24px rgba(201, 168, 76, 0.25);

  /* Transitions */
  --ease-out: cubic-bezier(0.16, 1, 0.3, 1);
  --ease-in-out: cubic-bezier(0.4, 0, 0.2, 1);
  --duration-fast: 150ms;
  --duration-normal: 300ms;
  --duration-slow: 600ms;
}
```

---

*This design system is built on research of 7+ competitor platforms, the existing Trideva brand identity (tredevaastro.com and tredevastore.com), and 2025–2026 premium web design trends. It is designed to make Trideva Puja the most visually stunning and emotionally compelling platform in India's religious services industry.*
