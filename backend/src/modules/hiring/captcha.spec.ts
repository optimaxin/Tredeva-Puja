import { describe, expect, it } from 'vitest';
import { NoopCaptchaVerifier, TurnstileCaptchaVerifier } from './captcha.js';
import { codeOf } from '../pandits/testing/helpers.js';

const json = (body: unknown, status = 200) =>
  Promise.resolve(
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }),
  );

describe('captcha verifiers', () => {
  it('the no-op verifier is disabled and always passes', async () => {
    const v = new NoopCaptchaVerifier();
    expect(v.isEnabled()).toBe(false);
    expect(await v.verify()).toBe(true);
  });

  it('Turnstile posts the secret, token and ip to siteverify and trusts only success:true', async () => {
    const seen: { url: string; body: URLSearchParams }[] = [];
    const v = new TurnstileCaptchaVerifier('s3cret', ((
      url: string,
      init: { body: URLSearchParams },
    ) => {
      seen.push({ url, body: init.body });
      return json({ success: init.body.get('response') === 'good' });
    }) as unknown as typeof fetch);
    expect(v.isEnabled()).toBe(true);
    expect(await v.verify('good', '203.0.113.5')).toBe(true);
    expect(await v.verify('bad', null)).toBe(false);
    expect(seen[0]!.url).toBe('https://challenges.cloudflare.com/turnstile/v0/siteverify');
    expect(seen[0]!.body.get('secret')).toBe('s3cret');
    expect(seen[0]!.body.get('remoteip')).toBe('203.0.113.5');
    expect(seen[1]!.body.has('remoteip')).toBe(false);
  });

  it('fails closed without a token, with an oversized token or an odd answer', async () => {
    let calls = 0;
    const v = new TurnstileCaptchaVerifier('s', () => {
      calls += 1;
      return json({ success: 'true' });
    });
    expect(await v.verify(undefined, null)).toBe(false);
    expect(await v.verify('', null)).toBe(false);
    expect(await v.verify('x'.repeat(3000), null)).toBe(false);
    expect(calls).toBe(0);
    expect(await v.verify('tok', null)).toBe(false); // success must be the boolean true
  });

  it('answers 503 CAPTCHA_UNAVAILABLE when Cloudflare cannot be reached', async () => {
    const down = new TurnstileCaptchaVerifier('s', () => Promise.reject(new Error('net')));
    expect(await codeOf(down.verify('tok', null))).toBe('CAPTCHA_UNAVAILABLE');
    const bad = new TurnstileCaptchaVerifier('s', () => json({}, 500));
    expect(await codeOf(bad.verify('tok', null))).toBe('CAPTCHA_UNAVAILABLE');
  });
});
