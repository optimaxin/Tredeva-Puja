import { maskEmail, maskPhone, redactPii, REDACTED } from './pii-mask.js';

describe('masking', () => {
  it('masks emails keeping the first letter and the domain', () => {
    expect(maskEmail('asha@example.com')).toBe('a***@example.com');
    expect(maskEmail('nope')).toBe('***');
  });

  it('masks phones keeping +CC and the last 4 digits', () => {
    expect(maskPhone('+919876543210')).toBe('+91******3210');
    expect(maskPhone('9876543210')).toBe('******3210');
    expect(maskPhone('12345')).toBe('*****');
    expect(maskPhone('+919876543210')).not.toContain('98765');
  });
});

describe('redactPii', () => {
  it('redacts PII by key name at any depth and keeps ids and roles', () => {
    const out = redactPii({
      id: 'abc',
      roles: ['admin', 'customer'],
      email: 'a@b.in',
      phone: '+919876543210',
      user: { displayName: 'Asha', line1: '12 MG Road', landmark: 'temple', locale: 'en' },
      emailEnc: 'v1:x:y:z',
      phoneHash: 'deadbeef',
      list: [{ gotra: 'Kashyap', relation: 'father' }],
      Authorization: 'Bearer abc',
    });
    expect(out).toEqual({
      id: 'abc',
      roles: ['admin', 'customer'],
      email: REDACTED,
      phone: REDACTED,
      user: { displayName: REDACTED, line1: REDACTED, landmark: REDACTED, locale: 'en' },
      emailEnc: REDACTED,
      phoneHash: REDACTED,
      list: [{ gotra: REDACTED, relation: 'father' }],
      Authorization: REDACTED,
    });
  });

  it('redacts PII-looking values under innocent keys', () => {
    const out = redactPii({
      note: 'contact asha@example.com',
      misc: '+91 98765 43210',
      ok: 'granted',
    });
    expect(out).toEqual({ note: REDACTED, misc: REDACTED, ok: 'granted' });
  });

  it('does not mutate its input and tolerates primitives, nulls and dates', () => {
    const input = { email: 'a@b.in', n: 1, nil: null, at: new Date('2026-01-01T00:00:00Z') };
    const out = redactPii(input) as Record<string, unknown>;
    expect(input.email).toBe('a@b.in');
    expect(out).toMatchObject({ n: 1, nil: null, at: '2026-01-01T00:00:00.000Z' });
    expect(redactPii(null)).toBeNull();
    expect(redactPii(5)).toBe(5);
  });
});
