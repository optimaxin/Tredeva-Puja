import type { RefundPolicyData, PricingConfigData } from '../pricing/config.js';
import type { PricingConfigSnapshot, PricingInput } from '../pricing/price-quote.js';

/** Same numbers as the 0010 seed: PLACEHOLDERS, used only so tests have something realistic to price with. */
export const placeholderPricingData = (): PricingConfigData => ({
  gstBps: 1800,
  sacCode: '999799',
  minLeadMinutes: 120,
  quoteTtlMinutes: 15,
  slotStepMinutes: 30,
  dayStart: '05:00',
  dayEnd: '21:00',
  travelBufferMinutes: 45,
  tiers: [
    { tier: 'standard', premiumBps: 0 },
    { tier: 'senior', premiumBps: 2000 },
  ],
  urgencyRules: [
    { maxLeadMinutes: 360, premiumBps: 1500 },
    { maxLeadMinutes: 1440, premiumBps: 500 },
  ],
  timeOfDayWindows: [
    { code: 'early_morning', startHour: 4, endHour: 6, premiumBps: 500 },
    { code: 'late_night', startHour: 21, endHour: 4, premiumBps: 1500 },
  ],
});

export const placeholderRefundPolicyData = (): RefundPolicyData => ({
  freeCancelHoursBefore: 24,
  beforeAssignmentBps: 10_000,
  afterAssignmentBps: 7500,
  afterDispatchBps: 2500,
  afterStartBps: 0,
  adminApprovalAbovePaise: 500_000,
});

export const snapshot = (over: Partial<PricingConfigSnapshot> = {}): PricingConfigSnapshot => ({
  version: 1,
  isPlaceholder: true,
  data: placeholderPricingData(),
  cityBands: [{ matchType: 'default', matchValue: '*', band: 'B', multiplierBps: 10_000 }],
  festivalSurges: [],
  shubhMuhurats: [],
  ...over,
});

export const PUJA_ID = '11111111-1111-4111-8111-111111111111';
export const CATEGORY_ID = '22222222-2222-4222-8222-222222222222';

/** `now` = 2026-12-01 05:30 IST. */
export const NOW = new Date('2026-12-01T00:00:00Z');

export const pricingInput = (over: Partial<PricingInput> = {}): PricingInput => ({
  pujaTypeId: PUJA_ID,
  categoryId: CATEGORY_ID,
  mode: 'offline',
  basePricePaise: 100_000,
  // 2026-12-06 10:00 IST: five days out, no time-of-day window
  scheduledFor: new Date('2026-12-06T04:30:00Z'),
  now: NOW,
  cityKey: { city: 'Bengaluru', state: 'Karnataka', pincode: '560001' },
  tier: 'standard',
  quantity: 1,
  ...over,
});

import type { NewBooking } from '../repositories/records.js';
import { priceQuote } from '../pricing/price-quote.js';

export const CUSTOMER_ID = '00000000-0000-4000-8000-0000000000c1';

/** A valid `payment_pending`-bound booking row for repository-level tests. */
export function newBooking(over: Partial<NewBooking> = {}): NewBooking {
  const input = pricingInput();
  const quote = priceQuote(input, snapshot());
  return {
    code: `TP-${Math.random().toString(36).slice(2, 8).toUpperCase().padEnd(6, 'X')}`,
    customerId: CUSTOMER_ID,
    pujaTypeId: PUJA_ID,
    mode: 'offline',
    scheduledFor: input.scheduledFor,
    durationMinutes: 120,
    bufferMinutes: 45,
    addressId: null,
    addressSnapshotEnc: null,
    city: 'Bengaluru',
    state: 'Karnataka',
    pincode: '560001',
    latitude: 12.9716,
    longitude: 77.5946,
    familyMemberId: null,
    sankalpName: null,
    gotra: null,
    language: 'hi',
    tier: 'standard',
    notes: null,
    quote,
    totalPaise: quote.totalPaise,
    configVersion: 1,
    quoteExpiresAt: new Date(quote.expiresAt),
    ...over,
  };
}
