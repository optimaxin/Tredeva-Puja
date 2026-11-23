import {
  ageOn,
  blockedDatesSchema,
  patchApplicationSchema,
  quizSubmissionSchema,
  saveBankSchema,
  todayIst,
  transitionSchema,
  weeklySchema,
} from './schemas.js';

const ok = (r: { success: boolean }) => r.success;
const day = (offset: number) =>
  new Date(Date.now() + offset * 86_400_000 + 5.5 * 3_600_000).toISOString().slice(0, 10);

describe('patchApplicationSchema', () => {
  it('rejects an empty body and unknown keys', () => {
    expect(ok(patchApplicationSchema.safeParse({}))).toBe(false);
    expect(ok(patchApplicationSchema.safeParse({ status: 'approved' }))).toBe(false);
    expect(ok(patchApplicationSchema.safeParse({ isOnline: true }))).toBe(false);
  });

  it('validates PAN (uppercased) and Aadhaar formats', () => {
    const pan = patchApplicationSchema.parse({ panNumber: ' abcde1234f ' });
    expect(pan.panNumber).toBe('ABCDE1234F');
    expect(ok(patchApplicationSchema.safeParse({ panNumber: 'ABCDE12345' }))).toBe(false);
    expect(ok(patchApplicationSchema.safeParse({ aadhaarNumber: '2345 6789 0123' }))).toBe(true);
    expect(ok(patchApplicationSchema.safeParse({ aadhaarNumber: '2345-6789-0123' }))).toBe(true);
    expect(ok(patchApplicationSchema.safeParse({ aadhaarNumber: '23456789012' }))).toBe(false);
    expect(ok(patchApplicationSchema.safeParse({ aadhaarNumber: '2345 6789 01AB' }))).toBe(false);
  });

  it('enforces the pandit age range', () => {
    const today = todayIst();
    const years = (n: number) => `${Number(today.slice(0, 4)) - n}${today.slice(4)}`;
    expect(ok(patchApplicationSchema.safeParse({ dateOfBirth: years(30) }))).toBe(true);
    expect(ok(patchApplicationSchema.safeParse({ dateOfBirth: years(17) }))).toBe(false);
    expect(ok(patchApplicationSchema.safeParse({ dateOfBirth: years(91) }))).toBe(false);
    expect(ok(patchApplicationSchema.safeParse({ dateOfBirth: '1990-02-30' }))).toBe(false);
    expect(ok(patchApplicationSchema.safeParse({ dateOfBirth: '12/04/1990' }))).toBe(false);
  });

  it('computes age on the birthday boundary', () => {
    expect(ageOn('2000-06-15', '2018-06-14')).toBe(17);
    expect(ageOn('2000-06-15', '2018-06-15')).toBe(18);
  });

  it('only accepts known specializations and languages, without duplicates', () => {
    expect(ok(patchApplicationSchema.safeParse({ specializations: ['havan', 'vivah'] }))).toBe(
      true,
    );
    expect(ok(patchApplicationSchema.safeParse({ specializations: ['black-magic'] }))).toBe(false);
    expect(ok(patchApplicationSchema.safeParse({ specializations: ['havan', 'havan'] }))).toBe(
      false,
    );
    expect(ok(patchApplicationSchema.safeParse({ languages: ['hi', 'xx'] }))).toBe(false);
  });

  it('requires the service centre and radius together', () => {
    const loc = { latitude: 25, longitude: 82 };
    expect(
      ok(patchApplicationSchema.safeParse({ serviceLocation: loc, serviceRadiusKm: 10 })),
    ).toBe(true);
    expect(
      ok(patchApplicationSchema.safeParse({ serviceLocation: null, serviceRadiusKm: null })),
    ).toBe(true);
    expect(ok(patchApplicationSchema.safeParse({ serviceLocation: loc }))).toBe(false);
    expect(ok(patchApplicationSchema.safeParse({ serviceRadiusKm: 10 }))).toBe(false);
    expect(
      ok(patchApplicationSchema.safeParse({ serviceLocation: loc, serviceRadiusKm: null })),
    ).toBe(false);
    expect(
      ok(patchApplicationSchema.safeParse({ serviceLocation: loc, serviceRadiusKm: 101 })),
    ).toBe(false);
    expect(
      ok(
        patchApplicationSchema.safeParse({
          serviceLocation: { latitude: 91, longitude: 0 },
          serviceRadiusKm: 5,
        }),
      ),
    ).toBe(false);
  });

  it('validates education entries and the experience range', () => {
    const entry = { degree: 'Shastri', institution: 'BHU', year: 2005 };
    expect(ok(patchApplicationSchema.safeParse({ education: [entry] }))).toBe(true);
    expect(ok(patchApplicationSchema.safeParse({ education: [{ ...entry, year: 2999 }] }))).toBe(
      false,
    );
    expect(ok(patchApplicationSchema.safeParse({ education: Array(11).fill(entry) }))).toBe(false);
    expect(ok(patchApplicationSchema.safeParse({ experienceYears: 81 }))).toBe(false);
    expect(ok(patchApplicationSchema.safeParse({ experienceYears: -1 }))).toBe(false);
    expect(ok(patchApplicationSchema.safeParse({ experienceYears: 0 }))).toBe(true);
  });

  it('turns a blank bio into null', () => {
    expect(patchApplicationSchema.parse({ bio: '   ' }).bio).toBeNull();
  });
});

describe('saveBankSchema', () => {
  const base = { accountHolder: 'Ramesh', accountNumber: '123456789012', ifsc: 'sbin0001234' };
  it('uppercases the IFSC and defaults the bank name to null', () => {
    expect(saveBankSchema.parse(base)).toMatchObject({ ifsc: 'SBIN0001234', bankName: null });
  });
  it('rejects short, long and non-numeric account numbers and bad IFSC codes', () => {
    expect(ok(saveBankSchema.safeParse({ ...base, accountNumber: '12345678' }))).toBe(false);
    expect(ok(saveBankSchema.safeParse({ ...base, accountNumber: '1234567890123456789' }))).toBe(
      false,
    );
    expect(ok(saveBankSchema.safeParse({ ...base, accountNumber: '12345678901A' }))).toBe(false);
    expect(ok(saveBankSchema.safeParse({ ...base, ifsc: 'SBIN1001234' }))).toBe(false);
    expect(ok(saveBankSchema.safeParse({ ...base, ifsc: 'SBIN000123' }))).toBe(false);
  });
});

describe('weeklySchema', () => {
  const w = (weekday: number, start: string, end: string) => ({ weekday, start, end });
  it('accepts 30-minute windows, up to 3 a day, and a 24:00 end', () => {
    expect(
      ok(
        weeklySchema.safeParse({
          windows: [w(1, '06:00', '09:30'), w(1, '10:00', '12:00'), w(1, '18:00', '24:00')],
        }),
      ),
    ).toBe(true);
    expect(ok(weeklySchema.safeParse({ windows: [] }))).toBe(true);
  });
  it('rejects a 4th window in a day, overlaps, reversed ranges and odd minutes', () => {
    expect(
      ok(
        weeklySchema.safeParse({
          windows: [
            w(1, '05:00', '06:00'),
            w(1, '07:00', '08:00'),
            w(1, '09:00', '10:00'),
            w(1, '11:00', '12:00'),
          ],
        }),
      ),
    ).toBe(false);
    expect(
      ok(weeklySchema.safeParse({ windows: [w(2, '08:00', '12:00'), w(2, '11:30', '14:00')] })),
    ).toBe(false);
    expect(ok(weeklySchema.safeParse({ windows: [w(2, '12:00', '08:00')] }))).toBe(false);
    expect(ok(weeklySchema.safeParse({ windows: [w(2, '08:00', '08:00')] }))).toBe(false);
    expect(ok(weeklySchema.safeParse({ windows: [w(2, '08:10', '09:00')] }))).toBe(false);
    expect(ok(weeklySchema.safeParse({ windows: [w(7, '08:00', '09:00')] }))).toBe(false);
  });
  it('allows touching windows (end == next start) on different days and the same day', () => {
    expect(
      ok(weeklySchema.safeParse({ windows: [w(1, '08:00', '10:00'), w(1, '10:00', '12:00')] })),
    ).toBe(true);
  });
});

describe('blockedDatesSchema', () => {
  it('accepts today and later, rejects the past, duplicates and impossible dates', () => {
    expect(
      ok(
        blockedDatesSchema.safeParse({
          dates: [{ date: day(0) }, { date: day(5), reason: 'Wedding' }],
        }),
      ),
    ).toBe(true);
    expect(ok(blockedDatesSchema.safeParse({ dates: [{ date: day(-1) }] }))).toBe(false);
    expect(ok(blockedDatesSchema.safeParse({ dates: [{ date: day(3) }, { date: day(3) }] }))).toBe(
      false,
    );
    expect(ok(blockedDatesSchema.safeParse({ dates: [{ date: '2099-02-31' }] }))).toBe(false);
  });
  it('caps the list at 120 dates', () => {
    const many = Array.from({ length: 121 }, (_, i) => ({ date: day(i) }));
    expect(ok(blockedDatesSchema.safeParse({ dates: many }))).toBe(false);
    expect(ok(blockedDatesSchema.safeParse({ dates: many.slice(0, 120) }))).toBe(true);
  });
});

describe('transitionSchema', () => {
  it('admins cannot request submit', () => {
    expect(ok(transitionSchema.safeParse({ action: 'submit' }))).toBe(false);
    expect(ok(transitionSchema.safeParse({ action: 'approve' }))).toBe(true);
  });
  it('schedule_interview needs both a time and an https link', () => {
    const base = { action: 'schedule_interview' };
    expect(ok(transitionSchema.safeParse(base))).toBe(false);
    expect(ok(transitionSchema.safeParse({ ...base, scheduledAt: '2030-01-01T10:00:00Z' }))).toBe(
      false,
    );
    expect(
      ok(
        transitionSchema.safeParse({
          ...base,
          scheduledAt: '2030-01-01T10:00:00Z',
          meetUrl: 'http://x.com/a',
        }),
      ),
    ).toBe(false);
    expect(
      ok(
        transitionSchema.safeParse({
          ...base,
          scheduledAt: '2030-01-01T10:00:00Z',
          meetUrl: 'https://meet.google.com/abc',
        }),
      ),
    ).toBe(true);
  });
  it('trims notes, rejects blank ones and unknown keys', () => {
    expect(transitionSchema.parse({ action: 'reject', note: '  not ok  ' }).note).toBe('not ok');
    expect(ok(transitionSchema.safeParse({ action: 'reject', note: '   ' }))).toBe(false);
    expect(ok(transitionSchema.safeParse({ action: 'reject', status: 'approved' }))).toBe(false);
  });
});

describe('quizSubmissionSchema', () => {
  it('requires well-formed answers', () => {
    expect(
      ok(quizSubmissionSchema.safeParse({ answers: [{ questionId: 'q1', optionIndex: 0 }] })),
    ).toBe(true);
    expect(
      ok(quizSubmissionSchema.safeParse({ answers: [{ questionId: 'q1', optionIndex: -1 }] })),
    ).toBe(false);
    expect(
      ok(quizSubmissionSchema.safeParse({ answers: [{ questionId: '', optionIndex: 0 }] })),
    ).toBe(false);
    expect(ok(quizSubmissionSchema.safeParse({}))).toBe(false);
  });
});
