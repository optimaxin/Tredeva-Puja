import { BadRequestException } from '@nestjs/common';
import {
  buildPage,
  clampLimit,
  decodeCursor,
  DEFAULT_PAGE_LIMIT,
  encodeCursor,
  InvalidCursorError,
  MAX_PAGE_LIMIT,
  parsePageQuery,
} from './cursor.js';

describe('cursor encoding', () => {
  it('round-trips a payload through an opaque base64url string', () => {
    const payload = { id: '0b7f3d1e', createdAt: '2026-01-01T00:00:00.000Z', n: 5 };
    const cursor = encodeCursor(payload);
    expect(cursor).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(cursor).not.toContain('0b7f3d1e');
    expect(decodeCursor(cursor)).toEqual(payload);
  });

  it.each([
    ['not base64url', 'a b c!'],
    ['not json', Buffer.from('hello').toString('base64url')],
    ['json array', Buffer.from('[1,2]').toString('base64url')],
    ['json scalar', Buffer.from('42').toString('base64url')],
    ['too long', 'a'.repeat(2000)],
  ])('rejects a malformed cursor (%s)', (_label, cursor) => {
    expect(() => decodeCursor(cursor)).toThrow(InvalidCursorError);
  });

  it('applies a caller-supplied shape validator', () => {
    const isIdCursor = (v: Record<string, unknown>): v is { id: string } =>
      typeof v.id === 'string';
    expect(decodeCursor(encodeCursor({ id: 'x' }), isIdCursor)).toEqual({ id: 'x' });
    expect(() => decodeCursor(encodeCursor({ id: 1 }), isIdCursor)).toThrow(InvalidCursorError);
  });
});

describe('clampLimit', () => {
  it('uses the default for missing or non-numeric input', () => {
    expect(clampLimit(undefined)).toBe(DEFAULT_PAGE_LIMIT);
    expect(clampLimit('abc')).toBe(DEFAULT_PAGE_LIMIT);
    expect(clampLimit(NaN)).toBe(DEFAULT_PAGE_LIMIT);
  });

  it('clamps to [1, max]', () => {
    expect(clampLimit('0')).toBe(1);
    expect(clampLimit(-5)).toBe(1);
    expect(clampLimit('50')).toBe(50);
    expect(clampLimit(10_000)).toBe(MAX_PAGE_LIMIT);
    expect(clampLimit(7.9)).toBe(7);
  });

  it('honours custom bounds', () => {
    expect(clampLimit(undefined, { defaultLimit: 5, maxLimit: 10 })).toBe(5);
    expect(clampLimit(99, { defaultLimit: 5, maxLimit: 10 })).toBe(10);
  });
});

describe('parsePageQuery', () => {
  it('returns limit + 1 as fetchLimit and no cursor for the first page', () => {
    expect(parsePageQuery({})).toEqual({ after: undefined, limit: 20, fetchLimit: 21 });
  });

  it('decodes the cursor', () => {
    const cursor = encodeCursor({ id: 'abc' });
    expect(parsePageQuery({ cursor, limit: '5' })).toEqual({
      after: { id: 'abc' },
      limit: 5,
      fetchLimit: 6,
    });
  });

  it('turns a bad cursor into a 400 INVALID_CURSOR', () => {
    try {
      parsePageQuery({ cursor: '%%%' });
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(BadRequestException);
      expect((e as BadRequestException).getResponse()).toMatchObject({ code: 'INVALID_CURSOR' });
    }
  });
});

describe('buildPage', () => {
  const rows = [1, 2, 3, 4, 5].map((id) => ({ id }));

  it('trims the extra row and emits a cursor from the last returned item', () => {
    const page = buildPage(rows.slice(0, 4), 3, (r) => ({ id: r.id }));
    expect(page.items.map((r) => r.id)).toEqual([1, 2, 3]);
    expect(page.nextCursor).not.toBeNull();
    expect(decodeCursor(page.nextCursor as string)).toEqual({ id: 3 });
  });

  it('has no next cursor on the last page', () => {
    expect(buildPage(rows.slice(0, 3), 3, (r) => ({ id: r.id }))).toEqual({
      items: rows.slice(0, 3),
      nextCursor: null,
    });
  });

  it('handles an empty result', () => {
    expect(buildPage([], 10, () => ({}))).toEqual({ items: [], nextCursor: null });
  });
});
