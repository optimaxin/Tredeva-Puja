import type { Locale } from "@/i18n/locales";

/**
 * SAMPLE homepage content. Every number, testimonial, partner temple, rating and price in
 * this file is INVENTED placeholder data for design review. It renders only when
 * SHOW_SAMPLE_CONTENT is true (dev / staging) and always carries a visible "Sample content"
 * tag. Replace with real, sourced data (API / CMS) before any of it can ship.
 */

export interface SampleTestimonial {
  quote: string;
  name: string;
  city: string;
  puja: string;
}

export interface SamplePuja {
  slug: string;
  name: string;
  description: string;
  duration: string;
  rating: number;
  reviews: number;
  price: number;
  priceNote: string;
}

export interface SampleStat {
  value: number;
  label: string;
  suffix?: string;
  decimals?: number;
  note?: string;
}

export interface HomeSample {
  hero: {
    quote: string;
    name: string;
    city: string;
    counterValue: number;
    counterText: string;
  };
  featured: {
    eyebrow: string;
    title: string;
    lead: string;
    cta: string;
    items: SamplePuja[];
    ratingLabel: string;
  };
  stats: {
    label: string;
    items: SampleStat[];
    annotation: string;
  };
  testimonials: {
    eyebrow: string;
    title: string;
    lead: string;
    items: SampleTestimonial[];
  };
  partners: {
    label: string;
    items: { name: string; city: string }[];
  };
}

const en: HomeSample = {
  hero: {
    quote:
      "We booked the Satyanarayan Puja for my parents’ anniversary. Everything arrived ready, and the pandit ji explained each step. It felt like a real ceremony.",
    name: "Priya S.",
    city: "Mumbai",
    counterValue: 12847,
    counterText: "pujas completed this month. Yours is next.",
  },
  featured: {
    eyebrow: "Featured pujas",
    title: "Ceremonies families ask for most",
    lead: "A few of the pujas people book first. Prices and ratings here are sample figures.",
    cta: "View all pujas",
    ratingLabel: "rated {rating} from {count} reviews",
    items: [
      {
        slug: "satyanarayan-puja",
        name: "Satyanarayan Puja",
        description:
          "A two-hour ceremony for prosperity and blessings, with katha and aarti.",
        duration: "2 hours",
        rating: 4.9,
        reviews: 342,
        price: 2499,
        priceNote: "incl. samagri",
      },
      {
        slug: "griha-pravesh",
        name: "Griha Pravesh",
        description:
          "Bless a new home with havan, kalash sthapana and a blessed threshold.",
        duration: "3 hours",
        rating: 4.8,
        reviews: 211,
        price: 5100,
        priceNote: "incl. samagri",
      },
      {
        slug: "lakshmi-puja",
        name: "Lakshmi Puja",
        description:
          "Invite abundance into the home on Diwali or any auspicious evening.",
        duration: "90 minutes",
        rating: 4.9,
        reviews: 188,
        price: 1899,
        priceNote: "incl. samagri",
      },
      {
        slug: "rudrabhishek",
        name: "Rudrabhishek",
        description: "A traditional abhishek of Lord Shiva with Vedic chanting.",
        duration: "2 hours",
        rating: 4.8,
        reviews: 129,
        price: 3200,
        priceNote: "incl. samagri",
      },
      {
        slug: "vastu-shanti",
        name: "Vastu Shanti",
        description: "Restore harmony to your space with a complete Vastu Shanti havan.",
        duration: "2.5 hours",
        rating: 4.7,
        reviews: 96,
        price: 4200,
        priceNote: "incl. samagri",
      },
    ],
  },
  stats: {
    label: "Sample figures for design review",
    annotation: "and counting",
    items: [
      { value: 12847, label: "Pujas completed this month" },
      { value: 520, suffix: "+", label: "Verified pandits" },
      { value: 48, suffix: "+", label: "Partner temples" },
      { value: 4.9, decimals: 1, label: "Average rating, out of 5" },
    ],
  },
  testimonials: {
    eyebrow: "In their words",
    title: "What it felt like at home",
    lead: "Sample testimonials, written for design review only.",
    items: [
      {
        quote:
          "My mother cried when the Griha Pravesh began. The kit was complete, the mantras were clear, and for once nobody was rushing around looking for a missing item.",
        name: "Ankit M.",
        city: "Pune",
        puja: "Griha Pravesh",
      },
      {
        quote:
          "I live abroad and joined my father’s puja over video. I could follow every mantra in Hindi.",
        name: "Meera K.",
        city: "Singapore",
        puja: "Live video puja",
      },
      {
        quote: "The offering reached the temple and I got my receipt the same day.",
        name: "Rohan D.",
        city: "Delhi",
        puja: "Temple chadava",
      },
    ],
  },
  partners: {
    label: "Sample temple names for design review",
    items: [
      { name: "Ganga Ghat Mandir", city: "Varanasi" },
      { name: "Lakshmi Narayan Mandir", city: "Jaipur" },
      { name: "Shiv Dham", city: "Ujjain" },
      { name: "Maa Durga Mandir", city: "Kolkata" },
      { name: "Hanuman Tekri", city: "Delhi" },
      { name: "Ram Janki Mandir", city: "Pune" },
    ],
  },
};

const hi: HomeSample = {
  hero: {
    quote:
      "हमने माता-पिता की सालगिरह पर सत्यनारायण पूजा बुक की। सब कुछ तैयार पहुँचा और पंडित जी ने हर चरण समझाया। सचमुच अनुष्ठान जैसा लगा।",
    name: "प्रिया एस.",
    city: "मुंबई",
    counterValue: 12847,
    counterText: "पूजाएँ इस महीने संपन्न हुईं। अगली आपकी हो।",
  },
  featured: {
    eyebrow: "चुनिंदा पूजाएँ",
    title: "जो अनुष्ठान परिवार सबसे ज़्यादा माँगते हैं",
    lead: "कुछ पूजाएँ जो लोग सबसे पहले बुक करते हैं। यहाँ दाम और रेटिंग नमूने के आँकड़े हैं।",
    cta: "सभी पूजाएँ देखें",
    ratingLabel: "{count} समीक्षाओं से {rating} रेटिंग",
    items: [
      {
        slug: "satyanarayan-puja",
        name: "सत्यनारायण पूजा",
        description: "समृद्धि और आशीर्वाद के लिए दो घंटे का अनुष्ठान, कथा और आरती सहित।",
        duration: "2 घंटे",
        rating: 4.9,
        reviews: 342,
        price: 2499,
        priceNote: "सामग्री सहित",
      },
      {
        slug: "griha-pravesh",
        name: "गृह प्रवेश",
        description: "नए घर को हवन, कलश स्थापना और शुभ देहरी के साथ आशीर्वाद दें।",
        duration: "3 घंटे",
        rating: 4.8,
        reviews: 211,
        price: 5100,
        priceNote: "सामग्री सहित",
      },
      {
        slug: "lakshmi-puja",
        name: "लक्ष्मी पूजा",
        description: "दीपावली या किसी भी शुभ संध्या पर घर में समृद्धि का स्वागत करें।",
        duration: "90 मिनट",
        rating: 4.9,
        reviews: 188,
        price: 1899,
        priceNote: "सामग्री सहित",
      },
      {
        slug: "rudrabhishek",
        name: "रुद्राभिषेक",
        description: "वैदिक मंत्रोच्चार के साथ भगवान शिव का पारंपरिक अभिषेक।",
        duration: "2 घंटे",
        rating: 4.8,
        reviews: 129,
        price: 3200,
        priceNote: "सामग्री सहित",
      },
      {
        slug: "vastu-shanti",
        name: "वास्तु शांति",
        description: "संपूर्ण वास्तु शांति हवन से अपने स्थान में सामंजस्य लौटाएँ।",
        duration: "2.5 घंटे",
        rating: 4.7,
        reviews: 96,
        price: 4200,
        priceNote: "सामग्री सहित",
      },
    ],
  },
  stats: {
    label: "डिज़ाइन समीक्षा के लिए नमूना आँकड़े",
    annotation: "और गिनती जारी है",
    items: [
      { value: 12847, label: "इस महीने संपन्न पूजाएँ" },
      { value: 520, suffix: "+", label: "सत्यापित पंडित" },
      { value: 48, suffix: "+", label: "साझेदार मंदिर" },
      { value: 4.9, decimals: 1, label: "औसत रेटिंग, 5 में से" },
    ],
  },
  testimonials: {
    eyebrow: "उन्हीं के शब्दों में",
    title: "घर पर कैसा लगा",
    lead: "ये नमूना प्रशंसापत्र हैं, केवल डिज़ाइन समीक्षा के लिए लिखे गए।",
    items: [
      {
        quote:
          "गृह प्रवेश शुरू होते ही मेरी माँ की आँखें भर आईं। किट पूरा था, मंत्र स्पष्ट थे, और पहली बार कोई किसी छूटी हुई चीज़ के लिए भाग-दौड़ नहीं कर रहा था।",
        name: "अंकित एम.",
        city: "पुणे",
        puja: "गृह प्रवेश",
      },
      {
        quote: "मैं विदेश में रहता हूँ और पिताजी की पूजा में वीडियो से जुड़ा। हर मंत्र हिंदी में समझ पाया।",
        name: "मीरा के.",
        city: "सिंगापुर",
        puja: "लाइव वीडियो पूजा",
      },
      {
        quote: "चढ़ावा मंदिर तक पहुँचा और उसी दिन मुझे रसीद मिल गई।",
        name: "रोहन डी.",
        city: "दिल्ली",
        puja: "मंदिर चढ़ावा",
      },
    ],
  },
  partners: {
    label: "डिज़ाइन समीक्षा के लिए नमूना मंदिर नाम",
    items: [
      { name: "गंगा घाट मंदिर", city: "वाराणसी" },
      { name: "लक्ष्मी नारायण मंदिर", city: "जयपुर" },
      { name: "शिव धाम", city: "उज्जैन" },
      { name: "माँ दुर्गा मंदिर", city: "कोलकाता" },
      { name: "हनुमान टेकरी", city: "दिल्ली" },
      { name: "राम जानकी मंदिर", city: "पुणे" },
    ],
  },
};

const SAMPLE: Partial<Record<Locale, HomeSample>> = { en, hi };

/** Sample (dev/staging) content exists in English and Hindi only: Marathi reads Hindi, other languages English. */
export function getHomeSample(locale: Locale): HomeSample {
  return SAMPLE[locale] ?? (locale === "mr" ? hi : en);
}
