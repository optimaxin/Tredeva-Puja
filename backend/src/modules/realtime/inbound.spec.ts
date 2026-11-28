import { z } from 'zod';
import { chatSendEventSchema } from '../chat/dto/schemas.js';
import { pingSchema } from '../tracking/ping.schema.js';
import { ackError, InboundRegistry, type InboundSpec } from './inbound.js';
import { CLIENT_EVENT } from './realtime.constants.js';

const spec = (event: string): InboundSpec => ({
  event,
  schema: z.strictObject({}),
  limit: { max: 1, windowMs: 1000 },
  handle: () => ({ ok: true }),
});

describe('InboundRegistry', () => {
  it('lists registered events and looks them up; unknown events have no spec', () => {
    const r = new InboundRegistry();
    r.register(spec('a'));
    r.register(spec('b'));
    expect(r.list().map((s) => s.event)).toEqual(['a', 'b']);
    expect(r.get('a')?.event).toBe('a');
    expect(r.get('zzz')).toBeUndefined();
  });

  it('refuses to register an event twice', () => {
    const r = new InboundRegistry();
    r.register(spec('a'));
    expect(() => r.register(spec('a'))).toThrow(/twice/);
  });
});

describe('ackError', () => {
  it('builds the error ack, with details only when given', () => {
    expect(ackError('X', 'msg')).toEqual({ error: { code: 'X', message: 'msg' } });
    expect(ackError('X', 'msg', ['a'])).toEqual({
      error: { code: 'X', message: 'msg', details: ['a'] },
    });
  });
});

describe('client event names', () => {
  it('are exactly the four the contract lists', () => {
    expect(Object.values(CLIENT_EVENT).sort()).toEqual(
      ['booking.join', 'booking.leave', 'chat.send', 'tracking.ping'].sort(),
    );
  });
});

describe('inbound schemas (strict)', () => {
  const id = '00000000-0000-4000-8000-000000000001';

  describe('chat.send', () => {
    const ok = { bookingId: id, body: 'namaste', clientId: 'c1' };
    it('accepts a well formed payload', () =>
      expect(chatSendEventSchema.safeParse(ok).success).toBe(true));
    it.each([
      ['empty body', { body: '' }],
      ['whitespace body', { body: '   ' }],
      ['body over 1000 chars', { body: 'a'.repeat(1001) }],
      ['missing clientId', { clientId: undefined }],
      ['empty clientId', { clientId: '' }],
      ['clientId over 80 chars', { clientId: 'c'.repeat(81) }],
      ['non uuid booking', { bookingId: 'abc' }],
      ['extra field', { role: 'admin' }],
      ['non string body', { body: 5 }],
    ])('rejects %s', (_n, over) =>
      expect(chatSendEventSchema.safeParse({ ...ok, ...over }).success).toBe(false),
    );
    it('accepts the 1 and 1000 char boundaries', () => {
      expect(chatSendEventSchema.safeParse({ ...ok, body: 'a' }).success).toBe(true);
      expect(chatSendEventSchema.safeParse({ ...ok, body: 'a'.repeat(1000) }).success).toBe(true);
    });
  });

  describe('tracking.ping', () => {
    it('rejects payloads that are not objects', () => {
      for (const v of [null, undefined, 'x', 5, [], [id]])
        expect(pingSchema.safeParse(v).success).toBe(false);
    });
  });
});
