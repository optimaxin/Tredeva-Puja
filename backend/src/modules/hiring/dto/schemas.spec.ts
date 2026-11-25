import { describe, expect, it } from 'vitest';
import {
  createAccountSchema,
  createDraftSchema,
  hiringTransitionSchema,
  patchHiringSchema,
  phoneInput,
  resetPasswordSchema,
  statusQuerySchema,
  temporaryPasswordSchema,
} from './schemas.js';

const ok = (r: { success: boolean }) => r.success;

describe('phoneInput', () => {
  it('normalises Indian mobiles to +91 and keeps valid E.164', () => {
    for (const raw of [
      '9876543210',
      '09876543210',
      '919876543210',
      '+919876543210',
      '98765 43210',
      '98765-43210',
    ]) {
      expect(phoneInput.parse(raw)).toBe('+919876543210');
    }
    expect(phoneInput.parse('+14155552671')).toBe('+14155552671');
  });
  it('rejects junk', () => {
    for (const bad of [
      '',
      '12345',
      '5876543210',
      '+0123456789',
      'abcdefghij',
      '+91 98765',
      '9876543210; drop table',
    ]) {
      expect(ok(phoneInput.safeParse(bad))).toBe(false);
    }
  });
});

describe('patchHiringSchema', () => {
  it('accepts a partial update and normalises values', () => {
    const v = patchHiringSchema.parse({
      phone: '98765 43210',
      email: ' A@B.Co ',
      panNumber: 'abcde1234f',
      state: 'Uttar Pradesh',
    });
    expect(v).toMatchObject({ phone: '+919876543210', email: 'a@b.co', panNumber: 'ABCDE1234F' });
  });
  it('is strict: unknown keys, empty bodies and bad values are rejected', () => {
    expect(ok(patchHiringSchema.safeParse({}))).toBe(false);
    expect(ok(patchHiringSchema.safeParse({ status: 'passed' }))).toBe(false);
    expect(ok(patchHiringSchema.safeParse({ accessTokenHash: 'x' }))).toBe(false);
    expect(ok(patchHiringSchema.safeParse({ state: 'Atlantis' }))).toBe(false);
    expect(ok(patchHiringSchema.safeParse({ panNumber: '12345' }))).toBe(false);
    expect(ok(patchHiringSchema.safeParse({ aadhaarNumber: '1234' }))).toBe(false);
    expect(ok(patchHiringSchema.safeParse({ email: 'not-an-email' }))).toBe(false);
    // email is mandatory for an application: it can be changed but never cleared
    expect(ok(patchHiringSchema.safeParse({ email: null }))).toBe(false);
    expect(ok(patchHiringSchema.safeParse({ dateOfBirth: '2015-01-01' }))).toBe(false);
    expect(ok(patchHiringSchema.safeParse({ specializations: ['not-a-puja'] }))).toBe(false);
  });
  it('consent can only be true', () => {
    expect(ok(patchHiringSchema.safeParse({ consent: true }))).toBe(true);
    expect(ok(patchHiringSchema.safeParse({ consent: false }))).toBe(false);
    expect(ok(patchHiringSchema.safeParse({ consent: 'yes' }))).toBe(false);
  });
  it('the map fields are gone: the old service area keys are rejected', () => {
    const point = { latitude: 25.3, longitude: 82.9 };
    expect(ok(patchHiringSchema.safeParse({ serviceLocation: point }))).toBe(false);
    expect(ok(patchHiringSchema.safeParse({ serviceRadiusKm: 10 }))).toBe(false);
    expect(ok(patchHiringSchema.safeParse({ serviceAddressText: 'Varanasi' }))).toBe(false);
  });
  it('accepts the travel answers and bounds the radius to 1..3000 km', () => {
    expect(
      ok(
        patchHiringSchema.safeParse({
          travelOutsideCity: true,
          travelOutsideIndia: false,
          travelRadiusKm: 250,
        }),
      ),
    ).toBe(true);
    expect(
      ok(patchHiringSchema.safeParse({ travelOutsideCity: false, travelRadiusKm: null })),
    ).toBe(true);
    expect(ok(patchHiringSchema.safeParse({ travelRadiusKm: 1 }))).toBe(true);
    expect(ok(patchHiringSchema.safeParse({ travelRadiusKm: 3000 }))).toBe(true);
    expect(ok(patchHiringSchema.safeParse({ travelRadiusKm: 0 }))).toBe(false);
    expect(ok(patchHiringSchema.safeParse({ travelRadiusKm: 3001 }))).toBe(false);
    expect(ok(patchHiringSchema.safeParse({ travelRadiusKm: 10.5 }))).toBe(false);
    expect(ok(patchHiringSchema.safeParse({ travelOutsideCity: 'yes' }))).toBe(false);
    expect(ok(patchHiringSchema.safeParse({ travelOutsideIndia: null }))).toBe(false);
  });
  it('gender can be set but never cleared', () => {
    expect(ok(patchHiringSchema.safeParse({ gender: 'female' }))).toBe(true);
    expect(ok(patchHiringSchema.safeParse({ gender: null }))).toBe(false);
    expect(ok(patchHiringSchema.safeParse({ gender: 'x' }))).toBe(false);
  });
  it('validates the weekly schedule like the pandit portal does', () => {
    const w = (weekday: number, start: string, end: string) => ({ weekday, start, end });
    expect(
      ok(
        patchHiringSchema.safeParse({
          weeklyAvailability: [w(1, '06:00', '12:00'), w(1, '14:00', '18:00')],
        }),
      ),
    ).toBe(true);
    expect(
      ok(
        patchHiringSchema.safeParse({
          weeklyAvailability: [w(1, '06:00', '12:00'), w(1, '11:30', '18:00')],
        }),
      ),
    ).toBe(false);
    expect(ok(patchHiringSchema.safeParse({ weeklyAvailability: [w(1, '12:00', '06:00')] }))).toBe(
      false,
    );
    expect(ok(patchHiringSchema.safeParse({ weeklyAvailability: [w(9, '06:00', '07:00')] }))).toBe(
      false,
    );
    expect(ok(patchHiringSchema.safeParse({ weeklyAvailability: [w(1, '06:10', '07:00')] }))).toBe(
      false,
    );
    expect(ok(patchHiringSchema.safeParse({ weeklyAvailability: [] }))).toBe(true);
  });
});

describe('createDraftSchema', () => {
  it('takes an optional turnstile token and honeypot only', () => {
    expect(ok(createDraftSchema.safeParse({}))).toBe(true);
    expect(ok(createDraftSchema.safeParse({ turnstileToken: 't', website: '' }))).toBe(true);
    expect(ok(createDraftSchema.safeParse({ status: 'passed' }))).toBe(false);
    expect(ok(createDraftSchema.safeParse({ turnstileToken: 'x'.repeat(3000) }))).toBe(false);
  });
});

describe('statusQuerySchema', () => {
  it('needs a reference; the token may come from the header instead', () => {
    expect(ok(statusQuerySchema.safeParse({ reference: 'TP-ABC234' }))).toBe(true);
    expect(ok(statusQuerySchema.safeParse({ reference: 'TP-ABC234', token: 't' }))).toBe(true);
    expect(ok(statusQuerySchema.safeParse({}))).toBe(false);
  });
});

describe('admin schemas', () => {
  it('transitions: only the screening actions, interview needs time and https link', () => {
    for (const action of ['request_changes', 'schedule_interview', 'pass', 'reject', 'reopen']) {
      const body =
        action === 'schedule_interview'
          ? { action, scheduledAt: new Date().toISOString(), meetUrl: 'https://meet.google.com/x' }
          : { action };
      expect(ok(hiringTransitionSchema.safeParse(body))).toBe(true);
    }
    expect(ok(hiringTransitionSchema.safeParse({ action: 'submit' }))).toBe(false);
    expect(ok(hiringTransitionSchema.safeParse({ action: 'create_account' }))).toBe(false);
    expect(ok(hiringTransitionSchema.safeParse({ action: 'schedule_interview' }))).toBe(false);
    expect(
      ok(
        hiringTransitionSchema.safeParse({
          action: 'schedule_interview',
          scheduledAt: new Date().toISOString(),
          meetUrl: 'http://x.co',
        }),
      ),
    ).toBe(false);
    expect(ok(hiringTransitionSchema.safeParse({ action: 'pass', extra: 1 }))).toBe(false);
  });

  it('typed temporary passwords need length, a letter and a digit, and no edge spaces', () => {
    expect(ok(temporaryPasswordSchema.safeParse('Sunrise-2026-pandit'))).toBe(true);
    for (const bad of [
      'short1A',
      'onlyletterslong',
      '1234567890123',
      ' Sunrise-2026 ',
      'x'.repeat(65) + '1',
    ]) {
      expect(ok(temporaryPasswordSchema.safeParse(bad))).toBe(false);
    }
  });

  it('create-account lower-cases the email and rejects extra keys', () => {
    expect(createAccountSchema.parse({ loginEmail: ' Ramesh@Example.COM ' }).loginEmail).toBe(
      'ramesh@example.com',
    );
    expect(ok(createAccountSchema.safeParse({ loginEmail: 'nope' }))).toBe(false);
    expect(ok(createAccountSchema.safeParse({ loginEmail: 'a@b.co', role: 'admin' }))).toBe(false);
    expect(ok(resetPasswordSchema.safeParse({}))).toBe(true);
    expect(ok(resetPasswordSchema.safeParse({ temporaryPassword: 'weak' }))).toBe(false);
  });
});
