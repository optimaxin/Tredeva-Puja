/**
 * SAMPLE content for the /pujas, /pujas/[slug], /chadava and /temples (Temple Pujas) pages.
 *
 * Everything in this file is invented placeholder data (puja catalogue, prices, ratings,
 * review counts, pandit profiles, temple names, offerings). It must NEVER reach production: every
 * consumer renders it only when SHOW_SAMPLE_CONTENT (src/lib/sample-content.ts) is true,
 * and each block it feeds carries a visible "Sample content" tag.
 *
 * Each text field has an English and a Hindi version. Keep both in step.
 */

import type { PujaCategory, PujaCity, PujaMotif } from "@/components/pages/puja-types";

export type L = { en: string; hi: string };

export type SampleCategory = PujaCategory;
export type SampleCity = PujaCity;
export type { PujaMotif };

export interface SamplePuja {
  slug: string;
  motif: PujaMotif;
  category: SampleCategory;
  name: L;
  /** One line for cards and the hero. */
  tagline: L;
  /** Two or three lines for cards. */
  summary: L;
  overview: L[];
  significance: L;
  benefits: L[];
  samagri: L[];
  /** What the pandit does, one sentence. */
  pandit: L;
  duration: L;
  /** INR, whole rupees. */
  price: number;
  rating: number;
  reviewCount: number;
  cities: SampleCity[];
  panditIds: string[];
  reviewIds: string[];
}

export const samplePujas: SamplePuja[] = [
  {
    slug: "satyanarayan",
    motif: "kalash",
    category: "everyday",
    name: { en: "Satyanarayan Puja", hi: "सत्यनारायण पूजा" },
    tagline: {
      en: "A katha of gratitude, held at home.",
      hi: "घर पर कृतज्ञता की कथा।",
    },
    summary: {
      en: "The five-chapter katha of Lord Vishnu, with aarti and prasad for the whole household.",
      hi: "भगवान विष्णु की पाँच अध्याय की कथा, आरती और पूरे परिवार के लिए प्रसाद के साथ।",
    },
    overview: [
      {
        en: "Satyanarayan Puja honours Lord Vishnu as the keeper of truth. Families hold it on a full-moon day, when a new chapter of life begins, or simply to say thank you.",
        hi: "सत्यनारायण पूजा में भगवान विष्णु को सत्य के पालनकर्ता के रूप में पूजा जाता है। परिवार इसे पूर्णिमा पर, जीवन के नए पड़ाव पर या बस आभार प्रकट करने के लिए करवाते हैं।",
      },
      {
        en: "The pandit sets up the kalash and mandap, narrates the katha chapter by chapter, and closes with aarti and the distribution of prasad.",
        hi: "पंडित जी कलश और मंडप सजाते हैं, अध्याय-दर-अध्याय कथा सुनाते हैं और आरती व प्रसाद वितरण के साथ पूजा संपन्न करते हैं।",
      },
    ],
    significance: {
      en: "The katha teaches that a promise kept and a grateful heart matter more than the size of any offering.",
      hi: "कथा सिखाती है कि निभाया हुआ वचन और कृतज्ञ मन किसी भी भेंट के आकार से बड़े होते हैं।",
    },
    benefits: [
      {
        en: "A calm, shared hour for the whole family",
        hi: "पूरे परिवार के लिए एक शांत, साझा घंटा",
      },
      {
        en: "A milestone or new beginning, marked with gratitude",
        hi: "किसी पड़ाव या नई शुरुआत का आभार के साथ स्मरण",
      },
      {
        en: "Panchamrit and sheera prasad to share with neighbours",
        hi: "पड़ोसियों में बाँटने के लिए पंचामृत और शीरे का प्रसाद",
      },
      {
        en: "A ceremony that fits into a single morning or evening",
        hi: "एक ही सुबह या शाम में पूरी हो जाने वाली पूजा",
      },
    ],
    samagri: [
      { en: "Kalash with mango leaves and coconut", hi: "आम के पत्तों और नारियल सहित कलश" },
      { en: "Roli, kumkum, akshat and chandan", hi: "रोली, कुमकुम, अक्षत और चंदन" },
      { en: "Panchamrit ingredients", hi: "पंचामृत की सामग्री" },
      { en: "Tulsi leaves and fresh flowers", hi: "तुलसी दल और ताज़े फूल" },
      { en: "Banana leaves for the mandap", hi: "मंडप के लिए केले के पत्ते" },
      { en: "Fruits and sheera ingredients", hi: "फल और शीरे की सामग्री" },
      { en: "Camphor, incense and a ghee diya", hi: "कपूर, धूप और घी का दीया" },
      { en: "Janeu, moli and a red cloth", hi: "जनेऊ, मौली और लाल वस्त्र" },
    ],
    pandit: {
      en: "Narrates the katha and leads the aarti.",
      hi: "कथा सुनाते हैं और आरती करवाते हैं।",
    },
    duration: { en: "About 2 hours", hi: "लगभग 2 घंटे" },
    price: 2499,
    rating: 4.9,
    reviewCount: 342,
    cities: ["delhiNcr", "mumbai", "varanasi", "bengaluru"],
    panditIds: ["ramesh", "anil", "suresh"],
    reviewIds: ["r1", "r2", "r3"],
  },
  {
    slug: "griha-pravesh",
    motif: "toran",
    category: "lifeEvent",
    name: { en: "Griha Pravesh", hi: "गृह प्रवेश" },
    tagline: {
      en: "Cross a new threshold with a blessing.",
      hi: "नई देहरी, आशीर्वाद के साथ।",
    },
    summary: {
      en: "The housewarming ceremony: Ganesh puja, Vastu shanti and a havan before the first meal.",
      hi: "गृह प्रवेश का अनुष्ठान: गणेश पूजन, वास्तु शांति और पहले भोजन से पहले हवन।",
    },
    overview: [
      {
        en: "Griha Pravesh welcomes a family into a new home. The ceremony begins at the threshold with a kalash and ends with the first pot of milk set to boil.",
        hi: "गृह प्रवेश नए घर में परिवार का स्वागत है। अनुष्ठान देहरी पर कलश से शुरू होता है और पहली बार दूध उबालने के साथ पूरा होता है।",
      },
      {
        en: "The pandit performs Ganesh puja, Vastu shanti and a short havan, then blesses each room in turn.",
        hi: "पंडित जी गणेश पूजन, वास्तु शांति और छोटा हवन करते हैं, फिर बारी-बारी से हर कमरे को आशीर्वाद देते हैं।",
      },
    ],
    significance: {
      en: "A home is treated as a living space that deserves a first blessing, before the furniture arrives and before the first meal.",
      hi: "घर को एक जीवंत स्थान माना जाता है, जिसे फ़र्नीचर आने और पहले भोजन से पहले पहला आशीर्वाद मिलना चाहिए।",
    },
    benefits: [
      {
        en: "A shared moment for the family on the first day",
        hi: "पहले दिन परिवार के लिए एक साझा क्षण",
      },
      {
        en: "Traditional Vastu shanti for the whole house",
        hi: "पूरे घर के लिए पारंपरिक वास्तु शांति",
      },
      {
        en: "A havan that fills the house with the smell of ghee and samidha",
        hi: "घी और समिधा की सुगंध से भरता हवन",
      },
      {
        en: "Guests can join for the aarti and prasad",
        hi: "आरती और प्रसाद के लिए अतिथि भी शामिल हो सकते हैं",
      },
    ],
    samagri: [
      { en: "Kalash, coconut and mango leaves", hi: "कलश, नारियल और आम के पत्ते" },
      { en: "Havan kund with samidha and ghee", hi: "समिधा और घी सहित हवन कुंड" },
      { en: "Navdhanya (nine grains)", hi: "नवधान्य (नौ अनाज)" },
      { en: "Roli, kumkum, akshat and turmeric", hi: "रोली, कुमकुम, अक्षत और हल्दी" },
      { en: "Marigold toran and flowers", hi: "गेंदे का तोरण और फूल" },
      {
        en: "A new pot and milk for the first boil",
        hi: "पहले उबाल के लिए नया बर्तन और दूध",
      },
      { en: "Camphor, incense and diyas", hi: "कपूर, धूप और दीये" },
      { en: "Paan, supari and fruits", hi: "पान, सुपारी और फल" },
    ],
    pandit: {
      en: "Leads the havan and blesses each room.",
      hi: "हवन करवाते हैं और हर कमरे को आशीर्वाद देते हैं।",
    },
    duration: { en: "About 3 hours", hi: "लगभग 3 घंटे" },
    price: 5100,
    rating: 4.8,
    reviewCount: 187,
    cities: ["delhiNcr", "mumbai", "bengaluru"],
    panditIds: ["ramesh", "suresh"],
    reviewIds: ["r2", "r4"],
  },
  {
    slug: "vivah",
    motif: "agni",
    category: "lifeEvent",
    name: { en: "Vivah Sanskar", hi: "विवाह संस्कार" },
    tagline: {
      en: "Seven steps, spoken in full.",
      hi: "सात फेरे, पूरे मंत्रों के साथ।",
    },
    summary: {
      en: "The Vedic wedding rites, from Ganesh sthapana to the saptapadi, led by an experienced pandit.",
      hi: "गणेश स्थापना से सप्तपदी तक वैदिक विवाह संस्कार, अनुभवी पंडित जी के साथ।",
    },
    overview: [
      {
        en: "A Vivah Sanskar is a sequence of rites, each with its own mantras and meaning. The pandit explains each one as it happens, so that families understand what they are taking part in.",
        hi: "विवाह संस्कार कई विधियों का क्रम है, जिनमें से हर एक के अपने मंत्र और अर्थ हैं। पंडित जी हर विधि के समय उसे समझाते हैं, ताकि परिवार जान सके कि वे किसमें भाग ले रहे हैं।",
      },
      {
        en: "The rites include Ganesh sthapana, kanyadaan, the lighting of the sacred fire, the pheras and the saptapadi.",
        hi: "विधियों में गणेश स्थापना, कन्यादान, पवित्र अग्नि प्रज्वलन, फेरे और सप्तपदी शामिल हैं।",
      },
    ],
    significance: {
      en: "The sacred fire is the witness. The seven steps are seven promises, made aloud, in front of both families.",
      hi: "पवित्र अग्नि साक्षी होती है। सात पग सात वचन हैं, जो दोनों परिवारों के सामने बोले जाते हैं।",
    },
    benefits: [
      {
        en: "Every rite explained in Hindi or English, as you prefer",
        hi: "हर विधि की व्याख्या, आपकी पसंद की हिंदी या अंग्रेज़ी में",
      },
      {
        en: "A pandit who keeps to the muhurat",
        hi: "मुहूर्त का ध्यान रखने वाले पंडित जी",
      },
      {
        en: "Samagri for the mandap and the havan, packed together",
        hi: "मंडप और हवन की सामग्री, एक साथ सुव्यवस्थित",
      },
      {
        en: "Time for the families to take part, not just watch",
        hi: "परिवारों के लिए केवल देखने नहीं, भाग लेने का समय",
      },
    ],
    samagri: [
      { en: "Havan kund, samidha and ghee", hi: "हवन कुंड, समिधा और घी" },
      { en: "Kalash for Ganesh sthapana", hi: "गणेश स्थापना का कलश" },
      {
        en: "Rice, barley and sesame for the offerings",
        hi: "आहुति के लिए चावल, जौ और तिल",
      },
      { en: "Roli, kumkum, haldi and sindoor", hi: "रोली, कुमकुम, हल्दी और सिंदूर" },
      { en: "Garlands (varmala) and flowers", hi: "वरमाला और फूल" },
      { en: "Mangalsutra thread and moli", hi: "मंगलसूत्र का धागा और मौली" },
      { en: "Paan, supari and dry fruits", hi: "पान, सुपारी और मेवे" },
      { en: "Camphor, incense and diyas", hi: "कपूर, धूप और दीये" },
    ],
    pandit: {
      en: "Conducts every rite and explains its meaning.",
      hi: "हर विधि करवाते हैं और उसका अर्थ समझाते हैं।",
    },
    duration: { en: "3 to 4 hours", hi: "3 से 4 घंटे" },
    price: 21000,
    rating: 4.9,
    reviewCount: 96,
    cities: ["delhiNcr", "mumbai", "varanasi"],
    panditIds: ["anil", "suresh"],
    reviewIds: ["r3", "r4"],
  },
  {
    slug: "mundan",
    motif: "lotusSun",
    category: "lifeEvent",
    name: { en: "Mundan Sanskar", hi: "मुंडन संस्कार" },
    tagline: {
      en: "A child’s first haircut, with a blessing.",
      hi: "बच्चे का पहला मुंडन, आशीर्वाद के साथ।",
    },
    summary: {
      en: "The chudakarana rite with Ganesh puja and sankalp, at home or at a temple of your choice.",
      hi: "गणेश पूजन और संकल्प के साथ चूड़ाकरण संस्कार, घर पर या आपके चुने मंदिर में।",
    },
    overview: [
      {
        en: "Mundan, or chudakarana, is the first haircut of a child. It is one of the traditional sanskars and is usually done in the first or third year.",
        hi: "मुंडन, यानी चूड़ाकरण, बच्चे का पहला केश-कर्तन है। यह पारंपरिक संस्कारों में से एक है और आमतौर पर पहले या तीसरे वर्ष में किया जाता है।",
      },
      {
        en: "The pandit begins with Ganesh puja and sankalp. After the haircut, the child is bathed and the family offers the hair according to custom.",
        hi: "पंडित जी गणेश पूजन और संकल्प से आरंभ करते हैं। केश-कर्तन के बाद बच्चे को स्नान कराया जाता है और परिवार परंपरा अनुसार केश अर्पित करता है।",
      },
    ],
    significance: {
      en: "The rite marks a fresh start for the child, and is traditionally believed to bring health and long life.",
      hi: "यह संस्कार बच्चे के लिए नई शुरुआत का प्रतीक है, और परंपरा में इसे स्वास्थ्य और दीर्घायु देने वाला माना जाता है।",
    },
    benefits: [
      {
        en: "A gentle, unhurried ceremony that suits a small child",
        hi: "छोटे बच्चे के अनुकूल, धीमा और सहज अनुष्ठान",
      },
      {
        en: "Grandparents and relatives can take part",
        hi: "दादा-दादी और रिश्तेदार भी शामिल हो सकते हैं",
      },
      {
        en: "Mantras and sankalp in the child’s name",
        hi: "बच्चे के नाम से मंत्र और संकल्प",
      },
      {
        en: "Held at home or at a temple you choose",
        hi: "घर पर या आपके चुने मंदिर में",
      },
    ],
    samagri: [
      { en: "Kalash, coconut and mango leaves", hi: "कलश, नारियल और आम के पत्ते" },
      { en: "Roli, kumkum, akshat and turmeric", hi: "रोली, कुमकुम, अक्षत और हल्दी" },
      { en: "Cow dung cakes and ghee for a small havan", hi: "छोटे हवन के लिए उपले और घी" },
      { en: "Fresh flowers and durva grass", hi: "ताज़े फूल और दूर्वा" },
      { en: "A new white cloth for the child", hi: "बच्चे के लिए नया सफ़ेद वस्त्र" },
      { en: "Sandalwood paste and sweets", hi: "चंदन का लेप और मिठाई" },
      { en: "Camphor, incense and a ghee diya", hi: "कपूर, धूप और घी का दीया" },
    ],
    pandit: {
      en: "Performs the rite and the Ganesh puja.",
      hi: "संस्कार और गणेश पूजन करवाते हैं।",
    },
    duration: { en: "About 90 minutes", hi: "लगभग 90 मिनट" },
    price: 3100,
    rating: 4.8,
    reviewCount: 124,
    cities: ["delhiNcr", "varanasi", "bengaluru"],
    panditIds: ["ramesh", "anil"],
    reviewIds: ["r1", "r4"],
  },
  {
    slug: "rudrabhishek",
    motif: "linga",
    category: "deity",
    name: { en: "Rudrabhishek", hi: "रुद्राभिषेक" },
    tagline: {
      en: "Water, milk and bilva for Mahadev.",
      hi: "महादेव के लिए जल, दूध और बिल्व।",
    },
    summary: {
      en: "The abhishek of Lord Shiva with Rudri path, bilva leaves and the five offerings.",
      hi: "रुद्री पाठ, बिल्वपत्र और पंचामृत के साथ भगवान शिव का अभिषेक।",
    },
    overview: [
      {
        en: "Rudrabhishek is the ritual bathing of the Shiva linga while the Rudram is recited. Water, milk, curd, honey and ghee are poured in turn.",
        hi: "रुद्राभिषेक में रुद्रम के पाठ के साथ शिवलिंग का विधिवत स्नान होता है। जल, दूध, दही, शहद और घी बारी-बारी से अर्पित किए जाते हैं।",
      },
      {
        en: "The pandit chants the Rudri path and guides the family through each offering. It is often held on Mondays, during Shravan or on Mahashivratri.",
        hi: "पंडित जी रुद्री पाठ करते हैं और हर अर्पण में परिवार का मार्गदर्शन करते हैं। यह प्रायः सोमवार, श्रावण या महाशिवरात्रि पर किया जाता है।",
      },
    ],
    significance: {
      en: "Shiva is called Ashutosh, the one who is pleased quickly. The abhishek is an act of surrender: the family gives, and asks for nothing specific.",
      hi: "शिव को आशुतोष कहा जाता है, जो शीघ्र प्रसन्न होते हैं। अभिषेक समर्पण का कर्म है: परिवार अर्पित करता है और कुछ विशेष नहीं माँगता।",
    },
    benefits: [
      {
        en: "A focused ceremony built around the Rudri path",
        hi: "रुद्री पाठ पर केंद्रित अनुष्ठान",
      },
      {
        en: "Traditionally observed for peace of mind and family wellbeing",
        hi: "परंपरा में मन की शांति और परिवार के कल्याण के लिए किया जाता है",
      },
      {
        en: "Every family member can pour the water and milk",
        hi: "परिवार का हर सदस्य जल और दूध अर्पित कर सकता है",
      },
      {
        en: "Ideal for Mondays, Shravan and Mahashivratri",
        hi: "सोमवार, श्रावण और महाशिवरात्रि के लिए उपयुक्त",
      },
    ],
    samagri: [
      {
        en: "Shiva linga with a copper base and vessel",
        hi: "तांबे के आधार और पात्र सहित शिवलिंग",
      },
      { en: "Gangajal, milk, curd, honey and ghee", hi: "गंगाजल, दूध, दही, शहद और घी" },
      { en: "Bilva leaves, dhatura and akand flowers", hi: "बिल्वपत्र, धतूरा और आक के फूल" },
      { en: "Bhasma, chandan and rudraksha", hi: "भस्म, चंदन और रुद्राक्ष" },
      { en: "Sugar, fruits and sweets", hi: "मिश्री, फल और मिठाई" },
      { en: "Camphor, incense and diyas", hi: "कपूर, धूप और दीये" },
    ],
    pandit: {
      en: "Recites the Rudri path and guides each offering.",
      hi: "रुद्री पाठ करते हैं और हर अर्पण का मार्गदर्शन करते हैं।",
    },
    duration: { en: "About 2 hours", hi: "लगभग 2 घंटे" },
    price: 3500,
    rating: 4.9,
    reviewCount: 211,
    cities: ["delhiNcr", "mumbai", "varanasi"],
    panditIds: ["anil", "suresh"],
    reviewIds: ["r1", "r3"],
  },
  {
    slug: "navgraha-shanti",
    motif: "navgraha",
    category: "deity",
    name: { en: "Navgraha Shanti", hi: "नवग्रह शांति" },
    tagline: {
      en: "A havan for the nine planets.",
      hi: "नौ ग्रहों के लिए हवन।",
    },
    summary: {
      en: "Nine planets, nine grains, nine mantras and a havan, performed with the family’s names in the sankalp.",
      hi: "नौ ग्रह, नौ अनाज, नौ मंत्र और हवन, परिवार के नाम के संकल्प के साथ।",
    },
    overview: [
      {
        en: "Navgraha Shanti is a puja to the nine planets of Vedic astrology: Surya, Chandra, Mangal, Budh, Guru, Shukra, Shani, Rahu and Ketu.",
        hi: "नवग्रह शांति वैदिक ज्योतिष के नौ ग्रहों की पूजा है: सूर्य, चंद्र, मंगल, बुध, गुरु, शुक्र, शनि, राहु और केतु।",
      },
      {
        en: "Each graha is invoked in its place on the navgraha mandala, offered its own grain and mantra, and the puja closes with a havan.",
        hi: "नवग्रह मंडल पर हर ग्रह का उसके स्थान पर आवाहन होता है, उसे अपना अनाज और मंत्र अर्पित किया जाता है, और पूजा हवन के साथ पूरी होती है।",
      },
    ],
    significance: {
      en: "It is traditionally held at the start of something new, or when a family wishes to settle a restless period.",
      hi: "परंपरा में इसे किसी नई शुरुआत पर, या तब करवाया जाता है जब परिवार किसी अशांत समय को शांत करना चाहता है।",
    },
    benefits: [
      {
        en: "A calm, structured ceremony around nine clear steps",
        hi: "नौ स्पष्ट चरणों में बँधा शांत, सुव्यवस्थित अनुष्ठान",
      },
      {
        en: "Sankalp spoken with your family’s names and gotra",
        hi: "आपके परिवार के नाम और गोत्र के साथ संकल्प",
      },
      {
        en: "A havan to close, with all nine grains offered",
        hi: "समापन पर हवन, सभी नौ अनाजों की आहुति के साथ",
      },
      {
        en: "Traditional beliefs, explained plainly, never promised as outcomes",
        hi: "पारंपरिक मान्यताएँ, सीधी भाषा में समझाई गईं, परिणाम की गारंटी के रूप में नहीं",
      },
    ],
    samagri: [
      {
        en: "Navgraha mandala cloth and nine small kalash",
        hi: "नवग्रह मंडल का वस्त्र और नौ छोटे कलश",
      },
      {
        en: "Navdhanya: wheat, rice, moong, chana and five more",
        hi: "नवधान्य: गेहूँ, चावल, मूँग, चना और पाँच और",
      },
      { en: "Nine colours of flowers and cloth", hi: "नौ रंगों के फूल और वस्त्र" },
      { en: "Havan kund, samidha and ghee", hi: "हवन कुंड, समिधा और घी" },
      { en: "Roli, kumkum, akshat and chandan", hi: "रोली, कुमकुम, अक्षत और चंदन" },
      { en: "Sesame, jaggery and sweets", hi: "तिल, गुड़ और मिठाई" },
      { en: "Camphor, incense and diyas", hi: "कपूर, धूप और दीये" },
    ],
    pandit: {
      en: "Invokes each graha and leads the havan.",
      hi: "हर ग्रह का आवाहन करते हैं और हवन करवाते हैं।",
    },
    duration: { en: "About 3 hours", hi: "लगभग 3 घंटे" },
    price: 4100,
    rating: 4.7,
    reviewCount: 78,
    cities: ["delhiNcr", "varanasi", "bengaluru"],
    panditIds: ["anil", "ramesh"],
    reviewIds: ["r2", "r3"],
  },
];

export interface SamplePandit {
  id: string;
  name: L;
  city: SampleCity;
  years: number;
  pujasDone: number;
  languages: L;
  /** Puja slugs this pandit performs. */
  specialties: string[];
}

export const samplePandits: SamplePandit[] = [
  {
    id: "ramesh",
    name: { en: "Pandit Ramesh Sharma", hi: "पंडित रमेश शर्मा" },
    city: "delhiNcr",
    years: 8,
    pujasDone: 342,
    languages: { en: "Hindi, Sanskrit, English", hi: "हिंदी, संस्कृत, अंग्रेज़ी" },
    specialties: ["satyanarayan", "griha-pravesh", "mundan", "navgraha-shanti"],
  },
  {
    id: "anil",
    name: { en: "Pandit Anil Tiwari", hi: "पंडित अनिल तिवारी" },
    city: "varanasi",
    years: 14,
    pujasDone: 780,
    languages: { en: "Hindi, Sanskrit", hi: "हिंदी, संस्कृत" },
    specialties: ["rudrabhishek", "vivah", "navgraha-shanti", "mundan", "satyanarayan"],
  },
  {
    id: "suresh",
    name: { en: "Pandit Suresh Joshi", hi: "पंडित सुरेश जोशी" },
    city: "mumbai",
    years: 11,
    pujasDone: 512,
    languages: { en: "Hindi, Marathi, English", hi: "हिंदी, मराठी, अंग्रेज़ी" },
    specialties: ["vivah", "griha-pravesh", "rudrabhishek", "satyanarayan"],
  },
];

export interface SampleReview {
  id: string;
  name: L;
  city: L;
  rating: number;
  text: L;
}

export const sampleReviews: SampleReview[] = [
  {
    id: "r1",
    name: { en: "Neha", hi: "नेहा" },
    city: { en: "Mumbai", hi: "मुंबई" },
    rating: 5,
    text: {
      en: "The pandit explained every step in simple Hindi and my parents followed along for the first time in years. The house smelled of ghee and camphor all evening.",
      hi: "पंडित जी ने हर चरण सरल हिंदी में समझाया और मेरे माता-पिता बरसों बाद पूरे मन से साथ बैठे। शाम भर घर में घी और कपूर की सुगंध रही।",
    },
  },
  {
    id: "r2",
    name: { en: "Rohit", hi: "रोहित" },
    city: { en: "Delhi NCR", hi: "दिल्ली एनसीआर" },
    rating: 5,
    text: {
      en: "Nothing was missing from the samagri, which is usually what goes wrong. We were not running to the market at the last minute.",
      hi: "सामग्री में कुछ भी कम नहीं था, जबकि अक्सर यही गड़बड़ होती है। हमें आख़िरी वक़्त बाज़ार नहीं भागना पड़ा।",
    },
  },
  {
    id: "r3",
    name: { en: "Meera", hi: "मीरा" },
    city: { en: "Varanasi", hi: "वाराणसी" },
    rating: 4,
    text: {
      en: "A dignified, unhurried ceremony. I would have liked a little more time for questions at the end.",
      hi: "गरिमापूर्ण और धीमा अनुष्ठान। अंत में सवाल पूछने के लिए थोड़ा और समय मिलता तो अच्छा लगता।",
    },
  },
  {
    id: "r4",
    name: { en: "Karthik", hi: "कार्तिक" },
    city: { en: "Bengaluru", hi: "बेंगलुरु" },
    rating: 5,
    text: {
      en: "Punctual, calm and clear about what each mantra meant. Our relatives asked for his number.",
      hi: "समय के पाबंद, शांत और हर मंत्र का अर्थ बताने वाले। हमारे रिश्तेदारों ने उनका नंबर माँगा।",
    },
  },
];

/** An item a devotee can send to a temple as chadava (a thing or an amount, not a ritual). */
export interface SampleTempleOffering {
  name: L;
  amount: number;
}

export type TemplePujaMode = "live" | "inPerson" | "recorded";

/** A puja the temple's own priests perform on a devotee's behalf (Temple Pujas page). */
export interface SampleTemplePuja {
  name: L;
  modes: TemplePujaMode[];
  /** INR, whole rupees. */
  amount: number;
}

/**
 * One sample temple feeds both pages: `offerings` is what /chadava shows (things you send),
 * `pujas` is what /temples shows (rituals the temple performs for you).
 */
export interface SampleTemple {
  id: string;
  name: L;
  city: SampleCity;
  deity: L;
  note: L;
  offerings: SampleTempleOffering[];
  pujas: SampleTemplePuja[];
}

export const sampleTemples: SampleTemple[] = [
  {
    id: "neelkanth",
    name: { en: "Shri Neelkanth Mandir", hi: "श्री नीलकंठ मंदिर" },
    city: "varanasi",
    deity: { en: "Lord Shiva", hi: "भगवान शिव" },
    note: {
      en: "A riverside Shiva temple known for its evening aarti.",
      hi: "नदी किनारे का शिव मंदिर, जो अपनी संध्या आरती के लिए जाना जाता है।",
    },
    offerings: [
      { name: { en: "Bilva and flowers", hi: "बिल्व और फूल" }, amount: 101 },
      { name: { en: "Ghee for the temple lamp", hi: "मंदिर के दीपक का घी" }, amount: 551 },
      { name: { en: "Annadan for a day", hi: "एक दिन का अन्नदान" }, amount: 2100 },
    ],
    pujas: [
      {
        name: { en: "Rudrabhishek", hi: "रुद्राभिषेक" },
        modes: ["live", "recorded"],
        amount: 1100,
      },
      {
        name: { en: "Evening aarti sankalp", hi: "संध्या आरती संकल्प" },
        modes: ["live", "inPerson"],
        amount: 351,
      },
    ],
  },
  {
    id: "ganeshwar",
    name: { en: "Ganeshwar Mandir", hi: "गणेश्वर मंदिर" },
    city: "mumbai",
    deity: { en: "Lord Ganesha", hi: "भगवान गणेश" },
    note: {
      en: "A neighbourhood Ganesha temple with a daily modak offering.",
      hi: "मोहल्ले का गणेश मंदिर, जहाँ रोज़ मोदक का भोग लगता है।",
    },
    offerings: [
      { name: { en: "Modak bhog", hi: "मोदक भोग" }, amount: 251 },
      { name: { en: "Durva garland", hi: "दूर्वा माला" }, amount: 501 },
    ],
    pujas: [
      {
        name: { en: "Ganesh Atharvashirsha path", hi: "गणेश अथर्वशीर्ष पाठ" },
        modes: ["live", "recorded"],
        amount: 751,
      },
    ],
  },
  {
    id: "annapurna",
    name: { en: "Devi Annapurna Mandir", hi: "देवी अन्नपूर्णा मंदिर" },
    city: "delhiNcr",
    deity: { en: "Goddess Annapurna", hi: "देवी अन्नपूर्णा" },
    note: {
      en: "A small temple that feeds visitors every afternoon.",
      hi: "छोटा-सा मंदिर, जहाँ हर दोपहर आने वालों को भोजन कराया जाता है।",
    },
    offerings: [
      { name: { en: "One meal for visitors", hi: "आगंतुकों के लिए एक भोजन" }, amount: 51 },
      { name: { en: "Weekly bhandara", hi: "साप्ताहिक भंडारा" }, amount: 5100 },
    ],
    pujas: [
      {
        name: { en: "Annapurna Stotra path", hi: "अन्नपूर्णा स्तोत्र पाठ" },
        modes: ["recorded", "inPerson"],
        amount: 501,
      },
    ],
  },
  {
    id: "hanuman",
    name: { en: "Sankat Mochan Hanuman Mandir", hi: "संकट मोचन हनुमान मंदिर" },
    city: "bengaluru",
    deity: { en: "Lord Hanuman", hi: "भगवान हनुमान" },
    note: {
      en: "A hillside Hanuman temple busiest on Tuesdays and Saturdays.",
      hi: "पहाड़ी पर बना हनुमान मंदिर, मंगलवार और शनिवार को सबसे अधिक भीड़ वाला।",
    },
    offerings: [
      { name: { en: "Sindoor and chola", hi: "सिंदूर और चोला" }, amount: 351 },
      { name: { en: "Oil for the evening lamps", hi: "संध्या दीपों का तेल" }, amount: 701 },
    ],
    pujas: [
      {
        name: { en: "Sundarkand path", hi: "सुंदरकांड पाठ" },
        modes: ["live", "inPerson"],
        amount: 1500,
      },
    ],
  },
];

export function getSamplePuja(slug: string): SamplePuja | undefined {
  return samplePujas.find((p) => p.slug === slug);
}

/** Up to `count` other pujas, same category first, then the rest. */
export function similarPujas(puja: SamplePuja, count = 3): SamplePuja[] {
  const others = samplePujas.filter((p) => p.slug !== puja.slug);
  const same = others.filter((p) => p.category === puja.category);
  const rest = others.filter((p) => p.category !== puja.category);
  return [...same, ...rest].slice(0, count);
}
