import { BadRequestException } from '@nestjs/common';

export const DEFAULT_PAGE_LIMIT = 20;
export const MAX_PAGE_LIMIT = 100;

export class InvalidCursorError extends Error {
  constructor(message = 'Invalid pagination cursor') {
    super(message);
    this.name = 'InvalidCursorError';
  }
}

/** Opaque cursor: base64url(JSON). Clients must treat it as a black box. */
export function encodeCursor(payload: Record<string, unknown>): string {
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

export function decodeCursor<T extends Record<string, unknown> = Record<string, unknown>>(
  cursor: string,
  validate?: (value: Record<string, unknown>) => value is T,
): T {
  if (!/^[A-Za-z0-9_-]+$/.test(cursor) || cursor.length > 1024) {
    throw new InvalidCursorError();
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  } catch {
    throw new InvalidCursorError();
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new InvalidCursorError();
  }
  const record = parsed as Record<string, unknown>;
  if (validate && !validate(record)) throw new InvalidCursorError();
  return record as T;
}

export interface LimitOptions {
  defaultLimit?: number;
  maxLimit?: number;
}

/** Parses a raw `limit` query value; clamps to [1, max], falls back to default. */
export function clampLimit(
  raw: unknown,
  { defaultLimit = DEFAULT_PAGE_LIMIT, maxLimit = MAX_PAGE_LIMIT }: LimitOptions = {},
): number {
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : NaN;
  if (!Number.isFinite(n)) return defaultLimit;
  return Math.min(Math.max(Math.trunc(n), 1), maxLimit);
}

export interface PageQuery<T extends Record<string, unknown>> {
  /** Decoded cursor payload, or undefined for the first page. */
  after: T | undefined;
  limit: number;
  /** Rows to fetch from the database: always limit + 1 so we can detect another page. */
  fetchLimit: number;
}

/** Turns raw `?cursor=&limit=` query values into a validated page query. */
export function parsePageQuery<T extends Record<string, unknown> = Record<string, unknown>>(
  query: { cursor?: unknown; limit?: unknown },
  options: LimitOptions & { validate?: (value: Record<string, unknown>) => value is T } = {},
): PageQuery<T> {
  const limit = clampLimit(query.limit, options);
  let after: T | undefined;
  if (query.cursor !== undefined && query.cursor !== '') {
    if (typeof query.cursor !== 'string') {
      throw new BadRequestException({
        code: 'INVALID_CURSOR',
        message: 'Invalid pagination cursor',
      });
    }
    try {
      after = decodeCursor<T>(query.cursor, options.validate);
    } catch (e) {
      if (e instanceof InvalidCursorError) {
        throw new BadRequestException({ code: 'INVALID_CURSOR', message: e.message });
      }
      throw e;
    }
  }
  return { after, limit, fetchLimit: limit + 1 };
}

export interface Page<TItem> {
  items: TItem[];
  nextCursor: string | null;
}

/**
 * Builds a page from rows fetched with `fetchLimit` (limit + 1). If an extra row came back
 * there is a next page and the cursor is built from the last returned item.
 */
export function buildPage<TItem>(
  rows: TItem[],
  limit: number,
  cursorFor: (lastItem: TItem) => Record<string, unknown>,
): Page<TItem> {
  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : rows;
  const last = items[items.length - 1];
  return {
    items,
    nextCursor: hasMore && last !== undefined ? encodeCursor(cursorFor(last)) : null,
  };
}
