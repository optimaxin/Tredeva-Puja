import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

export const REQUEST_ID_HEADER = 'x-request-id';

// Accept caller-supplied ids only when they are short and log-safe.
const SAFE_REQUEST_ID = /^[A-Za-z0-9._:-]{1,128}$/;

export function resolveRequestId(incoming: string | string[] | undefined): string {
  const candidate = Array.isArray(incoming) ? incoming[0] : incoming;
  return candidate && SAFE_REQUEST_ID.test(candidate) ? candidate : randomUUID();
}

type WithId = IncomingMessage & { id?: unknown };

/** Returns the request id attached by the request-id middleware ('unknown' if absent). */
export function getRequestId(req: IncomingMessage): string {
  const id = (req as WithId).id;
  return typeof id === 'string' && id.length > 0 ? id : 'unknown';
}

/**
 * Plain Express/Connect middleware: accepts X-Request-Id or generates a UUID,
 * stores it on `req.id` (picked up by pino-http) and echoes it on the response.
 */
export function requestIdMiddleware(
  req: IncomingMessage,
  res: ServerResponse,
  next: (err?: unknown) => void,
): void {
  const id = resolveRequestId(req.headers[REQUEST_ID_HEADER]);
  (req as WithId).id = id;
  res.setHeader('X-Request-Id', id);
  next();
}
