import { HttpException, HttpStatus, Logger } from '@nestjs/common';

export const CAPTCHA_VERIFIER = Symbol('CAPTCHA_VERIFIER');

/** Bot check for the public draft endpoint. */
export interface CaptchaVerifier {
  /** False when no secret is configured (the check is then skipped). */
  isEnabled(): boolean;
  /** True when the challenge passed. Throws a 503 HttpException when the provider cannot be reached. */
  verify(token: string | undefined, ip: string | null): Promise<boolean>;
}

/** Used when TURNSTILE_SECRET_KEY is not set: every request passes. */
export class NoopCaptchaVerifier implements CaptchaVerifier {
  isEnabled(): boolean {
    return false;
  }
  verify(): Promise<boolean> {
    return Promise.resolve(true);
  }
}

const SITEVERIFY = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

/** Cloudflare Turnstile server-side verification. Fails closed: no token, no draft. */
export class TurnstileCaptchaVerifier implements CaptchaVerifier {
  private readonly logger = new Logger(TurnstileCaptchaVerifier.name);

  constructor(
    private readonly secret: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  isEnabled(): boolean {
    return true;
  }

  async verify(token: string | undefined, ip: string | null): Promise<boolean> {
    if (!token || token.length > 2048) return false;
    const body = new URLSearchParams({ secret: this.secret, response: token });
    if (ip) body.set('remoteip', ip);
    let res: Response;
    try {
      res = await this.fetchImpl(SITEVERIFY, {
        method: 'POST',
        body,
        signal: AbortSignal.timeout(5000),
      });
    } catch {
      this.logger.warn('Turnstile siteverify unreachable');
      throw new HttpException(
        { code: 'CAPTCHA_UNAVAILABLE', message: 'Could not run the bot check. Try again shortly.' },
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    if (!res.ok) {
      throw new HttpException(
        { code: 'CAPTCHA_UNAVAILABLE', message: 'Could not run the bot check. Try again shortly.' },
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    const json = (await res.json().catch(() => null)) as { success?: unknown } | null;
    return json?.success === true;
  }
}
