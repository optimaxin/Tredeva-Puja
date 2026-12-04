/**
 * Per-route rate limits driven by env (AUTH_RATE_LIMIT_MAX, PAYMENTS_RATE_LIMIT_MAX; see env.schema.ts). `@Throttle`
 * runs at decoration time, before the parsed Env exists, so the limit is a resolver read on each request. A missing or
 * invalid value falls back to the schema default, so this can never disable the limit.
 */
export const AUTH_RATE_LIMIT_DEFAULT = 10;
export const PAYMENTS_RATE_LIMIT_DEFAULT = 20;

export function envLimit(name: string, fallback: number): number {
  const n = Number(process.env[name]);
  return Number.isInteger(n) && n >= 1 ? n : fallback;
}

export const authLimit = (): number => envLimit('AUTH_RATE_LIMIT_MAX', AUTH_RATE_LIMIT_DEFAULT);
export const paymentsLimit = (): number =>
  envLimit('PAYMENTS_RATE_LIMIT_MAX', PAYMENTS_RATE_LIMIT_DEFAULT);
