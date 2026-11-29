import { describe, expect, it } from 'vitest';
import { createSlotSchema } from './schemas.js';

describe('createSlotSchema window rule', () => {
  it('answers a validation failure (not a TypeError) when an instant has no offset', () => {
    const r = createSlotSchema.safeParse({
      startsAt: '2030-01-01T10:00:00',
      endsAt: '2030-01-01T11:00:00',
      capacity: 5,
    });
    expect(r.success).toBe(false);
  });

  it('still rejects an end before the start and accepts a normal window', () => {
    const bad = createSlotSchema.safeParse({
      startsAt: '2030-01-01T11:00:00+05:30',
      endsAt: '2030-01-01T10:00:00+05:30',
      capacity: 5,
    });
    expect(bad.success).toBe(false);
    const ok = createSlotSchema.safeParse({
      startsAt: '2030-01-01T10:00:00+05:30',
      endsAt: '2030-01-01T11:00:00+05:30',
      capacity: 5,
    });
    expect(ok.success).toBe(true);
  });
});
