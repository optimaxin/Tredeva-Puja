/** postgres.js errors may arrive wrapped (Drizzle puts the driver error in `cause`). */
export function uniqueViolationConstraint(err: unknown): string | undefined {
  for (let e: unknown = err, depth = 0; e && typeof e === 'object' && depth < 4; depth++) {
    const rec = e as {
      code?: unknown;
      constraint_name?: unknown;
      constraint?: unknown;
      cause?: unknown;
    };
    if (rec.code === '23505') {
      const name = rec.constraint_name ?? rec.constraint;
      return typeof name === 'string' ? name : '';
    }
    e = rec.cause;
  }
  return undefined;
}
