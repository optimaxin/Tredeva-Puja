import { z } from 'zod';
import { BOOKING_TIERS, CITY_BANDS, CITY_BAND_MATCH_TYPES } from '../../../db/schema/bookings.js';
import { hhmmToMinutes } from '../ist.js';

/**
 * Pricing configuration (docs/PHASE5_CONTRACT.md): the ONE zod schema that validates `pricing_config.data`.
 * Business numbers are configuration, never code. Every multiplier is >= 1.0 and every premium >= 0, so a quote
 * line can never be negative.
 */
export const MIN_MULTIPLIER_BPS = 10_000;
export const MAX_MULTIPLIER_BPS = 30_000;
export const MAX_PREMIUM_BPS = 10_000;

const bps = (min: number, max: number) => z.number().int().min(min).max(max);
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'HH:MM (24 h, IST)');

const tierRule = z.strictObject({
  tier: z.enum(BOOKING_TIERS),
  premiumBps: bps(0, MAX_PREMIUM_BPS),
});
const urgencyRule = z.strictObject({
  maxLeadMinutes: z
    .number()
    .int()
    .min(1)
    .max(60 * 24 * 30),
  premiumBps: bps(0, MAX_PREMIUM_BPS),
});
const timeWindow = z.strictObject({
  code: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/, 'lower_snake_case'),
  startHour: z.number().int().min(0).max(23),
  /** Exclusive. endHour <= startHour wraps past midnight (21 to 4 = 21:00-03:59). 24 = midnight. */
  endHour: z.number().int().min(0).max(24),
  premiumBps: bps(0, MAX_PREMIUM_BPS),
});

/** The set of IST hours (0-23) a window covers. */
export function windowHours(w: { startHour: number; endHour: number }): number[] {
  const end = w.endHour % 24;
  const hours: number[] = [];
  for (let h = 0; h < 24; h++) {
    const inside = w.startHour < end ? h >= w.startHour && h < end : h >= w.startHour || h < end;
    if (inside) hours.push(h);
  }
  return hours;
}

export const pricingConfigDataSchema = z
  .strictObject({
    gstBps: bps(0, 5000),
    sacCode: z.string().regex(/^[0-9]{4,8}$/, 'SAC code: 4 to 8 digits'),
    minLeadMinutes: z
      .number()
      .int()
      .min(0)
      .max(60 * 24 * 14),
    quoteTtlMinutes: z.number().int().min(1).max(1440),
    slotStepMinutes: z.number().int().min(10).max(120),
    dayStart: hhmm,
    dayEnd: hhmm,
    travelBufferMinutes: z.number().int().min(0).max(240),
    tiers: z.array(tierRule).min(1).max(BOOKING_TIERS.length),
    urgencyRules: z.array(urgencyRule).max(8),
    timeOfDayWindows: z.array(timeWindow).max(8),
  })
  .superRefine((c, ctx) => {
    const issue = (path: (string | number)[], message: string) =>
      ctx.addIssue({ code: 'custom', path, message });
    if (hhmmToMinutes(c.dayStart) >= hhmmToMinutes(c.dayEnd)) {
      issue(['dayEnd'], 'dayEnd must be after dayStart');
    }
    const tiers = new Set(c.tiers.map((t) => t.tier));
    if (tiers.size !== c.tiers.length) issue(['tiers'], 'each tier at most once');
    const standard = c.tiers.find((t) => t.tier === 'standard');
    if (!standard) issue(['tiers'], 'the standard tier is required');
    else if (standard.premiumBps !== 0) issue(['tiers'], 'the standard tier costs 0 extra');
    c.urgencyRules.forEach((r, i) => {
      const prev = c.urgencyRules[i - 1];
      if (prev && r.maxLeadMinutes <= prev.maxLeadMinutes) {
        issue(['urgencyRules', i, 'maxLeadMinutes'], 'must be strictly increasing');
      }
    });
    const seen = new Map<number, string>();
    const codes = new Set<string>();
    c.timeOfDayWindows.forEach((w, i) => {
      if (w.startHour === w.endHour % 24)
        issue(['timeOfDayWindows', i], 'empty or full-day window');
      if (codes.has(w.code)) issue(['timeOfDayWindows', i, 'code'], 'duplicate code');
      codes.add(w.code);
      for (const h of windowHours(w)) {
        const other = seen.get(h);
        if (other !== undefined)
          issue(['timeOfDayWindows', i], `overlaps window ${other} at hour ${h}`);
        seen.set(h, w.code);
      }
    });
  });
export type PricingConfigData = z.infer<typeof pricingConfigDataSchema>;

export const refundPolicyDataSchema = z
  .strictObject({
    /** Cancelling more than this many hours before the slot gets `beforeAssignmentBps`, whatever the status. */
    freeCancelHoursBefore: z
      .number()
      .int()
      .min(0)
      .max(24 * 30),
    beforeAssignmentBps: bps(0, 10_000),
    afterAssignmentBps: bps(0, 10_000),
    afterDispatchBps: bps(0, 10_000),
    afterStartBps: bps(0, 10_000),
    adminApprovalAbovePaise: z.number().int().min(0).max(100_000_000),
  })
  .superRefine((p, ctx) => {
    const chain: [keyof typeof p, keyof typeof p][] = [
      ['afterAssignmentBps', 'beforeAssignmentBps'],
      ['afterDispatchBps', 'afterAssignmentBps'],
      ['afterStartBps', 'afterDispatchBps'],
    ];
    for (const [later, earlier] of chain) {
      if (p[later] > p[earlier]) {
        ctx.addIssue({
          code: 'custom',
          path: [later],
          message: `${later} cannot exceed ${earlier} (a later cancellation never refunds more)`,
        });
      }
    }
  });
export type RefundPolicyData = z.infer<typeof refundPolicyDataSchema>;

// --------------------------------------------------------------------------- bands and surges
const multiplier = z.number().int().min(MIN_MULTIPLIER_BPS).max(MAX_MULTIPLIER_BPS);

const cityBandBase = z.strictObject({
  band: z.enum(CITY_BANDS),
  multiplierBps: multiplier,
});
export const cityBandInputSchema = z.discriminatedUnion('matchType', [
  cityBandBase.extend({
    matchType: z.literal('pincode_prefix'),
    matchValue: z.string().regex(/^[0-9]{2,6}$/, '2 to 6 digits'),
  }),
  cityBandBase.extend({
    matchType: z.literal('city'),
    matchValue: z.string().trim().min(2).max(80),
  }),
  cityBandBase.extend({ matchType: z.literal('default'), matchValue: z.literal('*').default('*') }),
]);
export type CityBandInput = z.infer<typeof cityBandInputSchema>;
export const CITY_MATCH_TYPES = CITY_BAND_MATCH_TYPES;

export const festivalSurgeInputSchema = z
  .strictObject({
    name: z.string().trim().min(1).max(120),
    startsOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-MM-DD'),
    endsOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-MM-DD'),
    multiplierBps: multiplier,
    pujaTypeId: z.uuid().nullable().default(null),
    categoryId: z.uuid().nullable().default(null),
  })
  .superRefine((s, ctx) => {
    if (s.endsOn < s.startsOn)
      ctx.addIssue({ code: 'custom', path: ['endsOn'], message: 'before startsOn' });
    if (s.pujaTypeId && s.categoryId) {
      ctx.addIssue({
        code: 'custom',
        path: ['categoryId'],
        message: 'scope by puja OR category, not both',
      });
    }
  });
export type FestivalSurgeInput = z.infer<typeof festivalSurgeInputSchema>;

/** Default Shubh Muhurat premium: +6 % (basis points), the high-demand price of an auspicious window. */
export const DEFAULT_MUHURAT_PREMIUM_BPS = 600;
const isoInstant = z.iso.datetime({ offset: true });
export const shubhMuhuratInputSchema = z
  .strictObject({
    pujaTypeId: z.uuid(),
    nameEn: z.string().trim().min(1).max(120),
    nameHi: z.string().trim().min(1).max(120).nullable().default(null),
    startsAt: isoInstant,
    endsAt: isoInstant,
    premiumBps: z.number().int().min(0).max(3000).default(DEFAULT_MUHURAT_PREMIUM_BPS),
  })
  .superRefine((m, ctx) => {
    const ms = new Date(m.endsAt).getTime() - new Date(m.startsAt).getTime();
    if (ms <= 0) ctx.addIssue({ code: 'custom', path: ['endsAt'], message: 'before startsAt' });
    if (ms > 24 * 3_600_000)
      ctx.addIssue({ code: 'custom', path: ['endsAt'], message: 'a muhurat is at most 24 hours' });
  });
export type ShubhMuhuratInput = z.infer<typeof shubhMuhuratInputSchema>;

/** Normalised form used for `city` matching (lower case, single spaces). Same rule SQL checks on insert. */
export const normaliseCity = (city: string): string =>
  city.normalize('NFC').trim().toLowerCase().replace(/\s+/g, ' ');
