import {
  addDays,
  bucketStart,
  bucketStarts,
  istDay,
  istIso,
  istStartOf,
  parseDay,
  previousRange,
  resolveRange,
} from './range.js';

const code = (fn: () => unknown): string | undefined => {
  try {
    fn();
    return undefined;
  } catch (err) {
    return (err as { getResponse(): { code?: string } }).getResponse().code;
  }
};

describe('IST day arithmetic', () => {
  it('buckets an instant into its IST day (the day turns at 18:30 UTC)', () => {
    expect(istDay(new Date('2026-12-01T18:29:59.999Z'))).toBe('2026-12-01');
    expect(istDay(new Date('2026-12-01T18:30:00.000Z'))).toBe('2026-12-02');
    expect(istDay(new Date('2026-12-31T18:30:00.000Z'))).toBe('2027-01-01');
    expect(istStartOf('2026-12-02').toISOString()).toBe('2026-12-01T18:30:00.000Z');
    expect(istIso(new Date('2026-12-01T18:30:00.000Z'))).toBe('2026-12-02T00:00:00+05:30');
  });

  it('parses only real calendar days', () => {
    expect(parseDay('2026-02-29')).toBeNull();
    expect(parseDay('2028-02-29')).not.toBeNull();
    expect(parseDay('2026-1-1')).toBeNull();
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });
});

describe('resolveRange', () => {
  const now = new Date('2026-12-10T10:00:00Z'); // 15:30 IST on 10 Dec

  it('defaults to the last 30 days ending today (IST), as half-open IST instants', () => {
    const r = resolveRange({}, now, 366);
    expect(r).toMatchObject({ from: '2026-11-11', to: '2026-12-10', days: 30 });
    expect(r.start.toISOString()).toBe('2026-11-10T18:30:00.000Z');
    expect(r.end.toISOString()).toBe('2026-12-10T18:30:00.000Z');
  });

  it('today is the IST day even right after midnight IST', () => {
    const justPast = new Date('2026-12-10T18:31:00Z'); // 00:01 IST on 11 Dec
    expect(resolveRange({}, justPast, 366).to).toBe('2026-12-11');
  });

  it('a lone `from` runs to today, a lone `to` looks 30 days back', () => {
    expect(resolveRange({ from: '2026-12-01' }, now, 366)).toMatchObject({
      to: '2026-12-10',
      days: 10,
    });
    expect(resolveRange({ to: '2026-12-10' }, now, 366)).toMatchObject({
      from: '2026-11-11',
      days: 30,
    });
  });

  it('refuses to before from (400), a span over the maximum (422) and a made-up date', () => {
    expect(code(() => resolveRange({ from: '2026-12-05', to: '2026-12-01' }, now, 366))).toBe(
      'VALIDATION_ERROR',
    );
    expect(code(() => resolveRange({ from: '2025-01-01', to: '2026-12-10' }, now, 366))).toBe(
      'RANGE_TOO_LARGE',
    );
    expect(code(() => resolveRange({ from: '2026-12-01', to: '2026-12-92' }, now, 366))).toBe(
      'VALIDATION_ERROR',
    );
    // exactly 366 days is allowed, 367 is not
    expect(resolveRange({ from: '2025-12-10', to: '2026-12-10' }, now, 366).days).toBe(366);
    expect(code(() => resolveRange({ from: '2025-12-09', to: '2026-12-10' }, now, 366))).toBe(
      'RANGE_TOO_LARGE',
    );
  });

  it('the previous period has the same length and ends the day before', () => {
    const r = resolveRange({ from: '2026-12-01', to: '2026-12-07' }, now, 366);
    const p = previousRange(r);
    expect(p).toMatchObject({ from: '2026-11-24', to: '2026-11-30', days: 7 });
    expect(p.end.getTime()).toBe(r.start.getTime());
  });
});

describe('buckets', () => {
  it('weeks start on Monday, months on the 1st', () => {
    expect(bucketStart('2026-12-01', 'week')).toBe('2026-11-30'); // a Tuesday
    expect(bucketStart('2026-12-06', 'week')).toBe('2026-11-30'); // Sunday
    expect(bucketStart('2026-12-07', 'week')).toBe('2026-12-07'); // Monday
    expect(bucketStart('2026-12-15', 'month')).toBe('2026-12-01');
    expect(bucketStart('2026-12-15', 'day')).toBe('2026-12-15');
  });

  it('lists every bucket of a range, including the partial first and last ones', () => {
    expect(bucketStarts('2026-12-01', '2026-12-03', 'day')).toEqual([
      '2026-12-01',
      '2026-12-02',
      '2026-12-03',
    ]);
    expect(bucketStarts('2026-12-01', '2026-12-08', 'week')).toEqual(['2026-11-30', '2026-12-07']);
    expect(bucketStarts('2026-11-20', '2027-01-05', 'month')).toEqual([
      '2026-11-01',
      '2026-12-01',
      '2027-01-01',
    ]);
    expect(bucketStarts('2025-12-10', '2026-12-10', 'day')).toHaveLength(366);
  });
});
