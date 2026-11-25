export { uniqueViolationConstraint } from '../../pandits/drizzle/pg-errors.js';

/** The SQLSTATE of a postgres.js error, which Drizzle may wrap in `cause`. */
export function pgErrorCode(err: unknown): string | undefined {
  for (let e: unknown = err, depth = 0; e && typeof e === 'object' && depth < 4; depth++) {
    const rec = e as { code?: unknown; cause?: unknown };
    if (typeof rec.code === 'string' && /^[0-9A-Z]{5}$/.test(rec.code)) return rec.code;
    e = rec.cause;
  }
  return undefined;
}

export const isForeignKeyViolation = (err: unknown): boolean => pgErrorCode(err) === '23503';
