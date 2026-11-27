import type { HoldingBooking, SlotCandidate } from '../repositories/records.js';
import { PUJA_ID } from '../testing/fixtures.js';
import { computeSlots, type SlotConfig, type SlotInput } from './compute-slots.js';

const DATE = '2026-12-03'; // a Thursday (weekday 4)
const NOW = new Date('2026-12-01T00:00:00Z');
const config: SlotConfig = {
  slotStepMinutes: 30,
  dayStart: '05:00',
  dayEnd: '21:00',
  travelBufferMinutes: 45,
  minLeadMinutes: 120,
};
const ist = (hhmm: string, date = DATE) => new Date(`${date}T${hhmm}:00+05:30`);
const pandit = (id: string, over: Partial<SlotCandidate> = {}): SlotCandidate => ({
  panditId: id,
  weekly: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, start: '05:00', end: '21:00' })),
  blockedDates: [],
  ...over,
});
const holding = (over: Partial<HoldingBooking>): HoldingBooking => ({
  id: 'h1',
  panditId: null,
  status: 'confirmed',
  pujaTypeId: PUJA_ID,
  mode: 'offline',
  city: 'bengaluru',
  scheduledFor: ist('10:00'),
  durationMinutes: 120,
  bufferMinutes: 45,
  quoteExpiresAt: null,
  ...over,
});
const input = (over: Partial<SlotInput> = {}): SlotInput => ({
  date: DATE,
  durationMinutes: 120,
  mode: 'offline',
  pujaTypeId: PUJA_ID,
  poolCity: 'bengaluru',
  now: NOW,
  config,
  candidates: [pandit('p1')],
  holding: [],
  holds: 'all',
  ...over,
});
const availability = (i: SlotInput) =>
  Object.fromEntries(
    computeSlots(i).map((s) => [
      new Date(s.startsAt).toLocaleTimeString('en-GB', {
        timeZone: 'Asia/Kolkata',
        hour: '2-digit',
        minute: '2-digit',
      }),
      s.available,
    ]),
  );

describe('computeSlots', () => {
  it('offers a candidate every step from dayStart up to (not including) dayEnd, on the IST clock', () => {
    const slots = computeSlots(input());
    expect(slots).toHaveLength(32);
    expect(slots[0]).toMatchObject({
      startsAt: ist('05:00').toISOString(),
      endsAt: ist('07:00').toISOString(),
    });
    expect(slots.at(-1)?.startsAt).toBe(ist('20:30').toISOString());
  });

  it('needs a weekly window covering [start - travel buffer, end]', () => {
    const a = availability(input());
    expect(a['05:00']).toBe(false); // would need the pandit from 04:15
    expect(a['05:30']).toBe(false); // from 04:45
    expect(a['05:45' as never]).toBeUndefined(); // 30-minute grid
    expect(a['06:00']).toBe(true); // covers 05:15-08:00
    expect(a['18:30']).toBe(true); // ends 20:30
    expect(a['19:00']).toBe(true); // ends exactly 21:00 = window end
    expect(a['19:30']).toBe(false); // ends 21:30, past the window
  });

  it('nobody is offered when there is no candidate, the date is blocked or the weekday has no window', () => {
    expect(Object.values(availability(input({ candidates: [] }))).some(Boolean)).toBe(false);
    expect(
      Object.values(
        availability(input({ candidates: [pandit('p1', { blockedDates: [DATE] })] })),
      ).some(Boolean),
    ).toBe(false);
    const noThursday = pandit('p1', {
      weekly: [0, 1, 2, 3, 5, 6].map((weekday) => ({ weekday, start: '05:00', end: '21:00' })),
    });
    expect(Object.values(availability(input({ candidates: [noThursday] }))).some(Boolean)).toBe(
      false,
    );
  });

  it('applies the minimum lead time', () => {
    const now = ist('09:00');
    const a = availability(input({ now }));
    expect(a['10:30']).toBe(false); // 1.5 h away
    expect(a['11:00']).toBe(true); // exactly 2 h
    expect(a['06:00']).toBe(false); // in the past
  });

  it('a pandit-assigned booking blocks the same busy range the DB exclusion constraint uses', () => {
    // existing 10:00-12:00 + 45 min buffer = busy until 12:45
    const a = availability(
      input({ holding: [holding({ id: 'h1', panditId: 'p1', status: 'pandit_assigned' })] }),
    );
    expect(a['07:00']).toBe(true); // ends 09:00, buffer to 09:45, before 10:00
    expect(a['07:30']).toBe(false); // buffer runs to 10:15
    expect(a['10:00']).toBe(false);
    expect(a['12:30']).toBe(false); // pandit still travelling until 12:45
    expect(a['13:00']).toBe(true);
  });

  it('another free pandit keeps the slot available', () => {
    const held = holding({ panditId: 'p1', status: 'pandit_assigned' });
    const a = availability(input({ candidates: [pandit('p1'), pandit('p2')], holding: [held] }));
    expect(a['10:00']).toBe(true);
  });

  it('confirmed bookings without a pandit yet compete for the same pool', () => {
    const unassigned = holding({ id: 'c1', status: 'confirmed' });
    expect(availability(input({ holding: [unassigned] }))['10:00']).toBe(false);
    // two pandits, one competing booking: one left
    expect(
      availability(input({ candidates: [pandit('p1'), pandit('p2')], holding: [unassigned] }))[
        '10:00'
      ],
    ).toBe(true);
    // two competing bookings and two pandits: none left
    expect(
      availability(
        input({
          candidates: [pandit('p1'), pandit('p2')],
          holding: [unassigned, holding({ id: 'c2', status: 'confirmed' })],
        }),
      )['10:00'],
    ).toBe(false);
  });

  it('competition is limited to the same puja and the same city (online: other online bookings)', () => {
    const base = { id: 'c1', status: 'confirmed' as const };
    const other = (over: Partial<HoldingBooking>) =>
      availability(input({ holding: [holding({ ...base, ...over })] }))['10:00'];
    expect(other({ pujaTypeId: '99999999-9999-4999-8999-999999999999' })).toBe(true);
    expect(other({ city: 'mumbai' })).toBe(true);
    expect(other({ mode: 'online', city: null })).toBe(true);
    const online = (over: Partial<HoldingBooking>) =>
      availability(
        input({ mode: 'online', poolCity: null, holding: [holding({ ...base, ...over })] }),
      )['10:00'];
    expect(online({ mode: 'online', city: null })).toBe(false);
    expect(online({ mode: 'offline' })).toBe(true);
  });

  it('an unexpired payment_pending holds the slot; an expired one, or holds=confirmed, does not', () => {
    const pending = (expires: string) =>
      holding({ id: 'w1', status: 'payment_pending', quoteExpiresAt: new Date(expires) });
    const live = pending('2026-12-01T00:10:00Z');
    expect(availability(input({ holding: [live] }))['10:00']).toBe(false);
    expect(availability(input({ holding: [pending('2026-11-30T23:59:00Z')] }))['10:00']).toBe(true);
    expect(availability(input({ holding: [live], holds: 'confirmed' }))['10:00']).toBe(true);
  });

  it('a booking that ended earlier or starts later does not matter', () => {
    const a = availability(
      input({
        holding: [
          holding({ panditId: 'p1', status: 'pandit_assigned', scheduledFor: ist('06:00') }),
        ],
      }),
    );
    expect(a['10:00']).toBe(true);
    const b = availability(
      input({
        holding: [
          holding({
            panditId: 'p1',
            status: 'pandit_assigned',
            scheduledFor: ist('15:00', '2026-12-04'),
          }),
        ],
      }),
    );
    expect(b['10:00']).toBe(true);
  });
});
