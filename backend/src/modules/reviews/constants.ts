/** Slice 9a (docs/PHASE9_CONTRACT.md, "9a Reviews and review calls"). Tag catalogue, windows, job names. */
export const REVIEW_TAGS = [
  { key: 'punctual', labelEn: 'Punctual', labelHi: 'समय के पाबंद' },
  { key: 'knowledgeable', labelEn: 'Knowledgeable', labelHi: 'ज्ञानी' },
  { key: 'respectful', labelEn: 'Respectful', labelHi: 'सम्मानजनक' },
  { key: 'clean_rituals', labelEn: 'Clean rituals', labelHi: 'शुद्ध विधि' },
  { key: 'clear_explanation', labelEn: 'Clear explanation', labelHi: 'स्पष्ट व्याख्या' },
  { key: 'good_communication', labelEn: 'Good communication', labelHi: 'अच्छा संवाद' },
  { key: 'late', labelEn: 'Arrived late', labelHi: 'देर से आए' },
  { key: 'unprofessional', labelEn: 'Unprofessional', labelHi: 'अव्यावसायिक' },
  { key: 'asked_extra_money', labelEn: 'Asked for extra money', labelHi: 'अतिरिक्त पैसे माँगे' },
  { key: 'shared_contact', labelEn: 'Shared personal contact', labelHi: 'निजी संपर्क साझा किया' },
] as const;
export const REVIEW_TAG_KEYS = REVIEW_TAGS.map((t) => t.key) as unknown as readonly [
  (typeof REVIEW_TAGS)[number]['key'],
  ...(typeof REVIEW_TAGS)[number]['key'][],
];
export type ReviewTag = (typeof REVIEW_TAGS)[number]['key'];

export const HOUR_MS = 3_600_000;
export const DAY_MS = 86_400_000;
/** A review may be written within this long after `completed_at`. */
export const REVIEW_WINDOW_MS = 14 * DAY_MS;
/** The review request goes out this long after completion, the single reminder after `REVIEW_REMINDER_AFTER_MS`. */
export const REVIEW_REQUEST_AFTER_MS = 2 * HOUR_MS;
export const REVIEW_REMINDER_AFTER_MS = 3 * DAY_MS;
/** A review call is due this long after completion. */
export const REVIEW_CALL_DUE_MS = 24 * HOUR_MS;
export const MAX_CALL_ATTEMPTS = 3;
/** A text of at least this many characters counts as a "detailed" review (same credit, documented). */
export const DETAILED_REVIEW_CHARS = 20;
export const RECONCILE_BATCH = 200;
/** Only completed bookings this recent are reconciled (older ones missed their window anyway). */
export const RECONCILE_LOOKBACK_MS = 30 * DAY_MS;
