import { z } from 'zod';
import { isTemplateName, type TemplateName } from '../templates.js';

/**
 * Which notification templates also go out on WhatsApp, as an env-configured map (WHATSAPP_TEMPLATES, JSON). Nothing is
 * hard-coded: WhatsApp business-initiated messages must use Meta-APPROVED templates, so the template names, their
 * languages and the order of their body placeholders belong to whoever got them approved. An unmapped notification
 * template is never sent on WhatsApp.
 *
 * Example:
 *   {"booking_assigned":{"name":"booking_confirmed_v1","params":["code","pujaName","scheduledFor"],
 *     "languages":{"en":"en","hi":"hi"}}}
 *
 * A param is a key of the notification's data. `pujaName` resolves to `pujaNameEn` / `pujaNameHi` by the user's locale
 * (then to the bare key); ISO instants are rendered in IST in the user's locale. Notification data never carries PII.
 */
const entrySchema = z.strictObject({
  /** Approved template name at Meta. */
  name: z.string().regex(/^[a-z0-9_]{1,512}$/, 'WhatsApp template names are lowercase letters, digits and underscores'),
  /** Body placeholders {{1}}, {{2}} ... in order, as data keys. */
  params: z.array(z.string().min(1).max(60)).max(10).default([]),
  /** Language code the template is approved in, per user locale. The `en` code is the fallback. */
  languages: z
    .strictObject({ en: z.string().min(2).max(10).default('en'), hi: z.string().min(2).max(10).default('hi') })
    .default({ en: 'en', hi: 'hi' }),
});

export type WhatsappTemplateEntry = z.infer<typeof entrySchema>;
export type WhatsappTemplateMap = Partial<Record<TemplateName, WhatsappTemplateEntry>>;

/** Parses the env value. Throws a readable Error on bad JSON, an unknown notification template or a bad entry. */
export function parseWhatsappTemplateMap(raw: string | undefined): WhatsappTemplateMap {
  if (raw === undefined || raw.trim() === '') return {};
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new Error('WHATSAPP_TEMPLATES must be valid JSON');
  }
  const parsed = z.record(z.string(), entrySchema).safeParse(json);
  if (!parsed.success) {
    throw new Error(`WHATSAPP_TEMPLATES: ${parsed.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`);
  }
  const out: WhatsappTemplateMap = {};
  for (const [key, entry] of Object.entries(parsed.data)) {
    if (!isTemplateName(key)) throw new Error(`WHATSAPP_TEMPLATES: "${key}" is not a notification template`);
    out[key] = entry;
  }
  return out;
}
