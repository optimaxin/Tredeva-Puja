import { createHmac } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PII_FIELDS } from '../../../common/crypto/pii-crypto.js';
import { createDispatchKit, type DispatchKit } from '../../dispatch/testing/kit.js';
import { NotificationDeliveryService } from '../notification-delivery.service.js';
import { NotificationsService } from '../notifications.service.js';
import { MetaWhatsappSender } from './meta-whatsapp-sender.js';
import { InMemoryWhatsappRepository } from './in-memory-whatsapp.repository.js';
import { parseWhatsappTemplateMap } from './template-map.js';
import { WhatsappChannel, resolveParam, type WhatsappSettings } from './whatsapp-channel.service.js';
import { WhatsappConsentService } from './whatsapp-consent.service.js';
import { RecordingWhatsappSender, WhatsappSendError } from './whatsapp.port.js';
import { WhatsappWebhookService } from './whatsapp-webhook.service.js';

const MAP = JSON.stringify({
  booking_assigned: { name: 'booking_confirmed_v1', params: ['code', 'pujaName', 'scheduledFor'] },
  booking_completed: { name: 'booking_done_v1', params: ['code'], languages: { en: 'en_IN', hi: 'hi' } },
  pandit_arrived: { name: 'pandit_arrived_v1', params: ['code', 'panditFirstName'] },
});
const PHONE = '+919876543210';
const SECRET = 'app-secret-for-tests';
const REF = { bookingId: 'b1', code: 'TP-ABC123' };
const ASSIGNED = {
  ...REF,
  pujaNameEn: 'Griha Pravesh',
  pujaNameHi: 'गृह प्रवेश',
  scheduledFor: '2026-12-10T04:30:00.000Z',
  audience: 'customer' as const,
  panditFirstName: 'Ramesh',
};

function setup(opts: { enabled?: boolean; optIn?: boolean; verified?: boolean; locale?: 'en' | 'hi' | 'te' } = {}) {
  const k = createDispatchKit();
  const user = k.user();
  k.withEmail(user);
  const row = k.identity.store.users.find((u) => u.id === user.id)!;
  row.phoneEnc = k.crypto.encrypt(PII_FIELDS.userPhone, PHONE);
  row.phoneHash = k.crypto.phoneHash(PHONE);
  row.phoneVerifiedAt = opts.verified === false ? null : k.clock();
  if (opts.locale) row.locale = opts.locale;
  const waRepo = new InMemoryWhatsappRepository(k.notificationsRepo);
  waRepo.phones.set(k.crypto.phoneHash(PHONE), [user.id]);
  const sender = new RecordingWhatsappSender();
  const settings: WhatsappSettings = {
    enabled: opts.enabled ?? true,
    templates: parseWhatsappTemplateMap(MAP),
    appSecret: SECRET,
    verifyToken: 'verify-me',
  };
  const channel = new WhatsappChannel(sender, waRepo, k.crypto, settings);
  const consent = new WhatsappConsentService(waRepo, settings, k.clock);
  const notifications = new NotificationsService(
    k.notificationsRepo,
    k.identity.users,
    k.queue,
    k.realtime,
    k.clock,
    channel,
  );
  const delivery = new NotificationDeliveryService(
    k.notificationsRepo,
    k.identity.users,
    k.crypto,
    k.emailSender,
    k.push,
    k.metrics,
    k.clock,
    channel,
  );
  const webhook = new WhatsappWebhookService(settings, waRepo, k.identity.users, k.crypto, consent, k.clock);
  const rows = async (id: string | null) =>
    (await k.notificationsRepo.listDeliveries(id!)).map((d) => [d.channel, d.status, d.error]);
  const ready = async () => {
    if (opts.optIn !== false) await waRepo.setConsent(user.id, 'opted_in', 'app', k.clock());
  };
  return { k, user, sender, waRepo, settings, channel, consent, notifications, delivery, webhook, rows, ready };
}
const final = { name: 'notify.deliver', attempt: 4, maxAttempts: 4, isFinalAttempt: true };
const notFinal = { ...final, attempt: 1, isFinalAttempt: false };

describe('WHATSAPP_TEMPLATES parsing', () => {
  it('is empty when unset, applies language defaults, and rejects bad input', () => {
    expect(parseWhatsappTemplateMap(undefined)).toEqual({});
    expect(parseWhatsappTemplateMap('  ')).toEqual({});
    const m = parseWhatsappTemplateMap(MAP);
    expect(m.booking_assigned).toEqual({
      name: 'booking_confirmed_v1',
      params: ['code', 'pujaName', 'scheduledFor'],
      languages: { en: 'en', hi: 'hi' },
    });
    expect(m.booking_completed!.languages).toEqual({ en: 'en_IN', hi: 'hi' });
    expect(() => parseWhatsappTemplateMap('{nope')).toThrow(/valid JSON/);
    expect(() => parseWhatsappTemplateMap('{"not_a_template":{"name":"x"}}')).toThrow(/not a notification template/);
    expect(() => parseWhatsappTemplateMap('{"booking_assigned":{"name":"Has Spaces"}}')).toThrow(/WHATSAPP_TEMPLATES/);
    expect(() => parseWhatsappTemplateMap('{"booking_assigned":{"name":"ok","extra":1}}')).toThrow();
  });
});

describe('resolveParam', () => {
  it('picks the locale variant, renders instants in IST and cleans whitespace', () => {
    expect(resolveParam('pujaName', ASSIGNED, 'en')).toBe('Griha Pravesh');
    expect(resolveParam('pujaName', ASSIGNED, 'hi')).toBe('गृह प्रवेश');
    expect(resolveParam('code', ASSIGNED, 'en')).toBe('TP-ABC123');
    expect(resolveParam('scheduledFor', ASSIGNED, 'en')).toMatch(/10 Dec/);
    expect(resolveParam('x', { x: 'a\n\n b\t   c' }, 'en')).toBe('a b c');
    expect(resolveParam('n', { n: 7 }, 'en')).toBe('7');
  });
  it('is null for missing, empty and non-text values', () => {
    expect(resolveParam('nope', ASSIGNED, 'en')).toBeNull();
    expect(resolveParam('x', { x: '  ' }, 'en')).toBeNull();
    expect(resolveParam('x', { x: null }, 'en')).toBeNull();
  });
});

describe('MetaWhatsappSender (stubbed fetch)', () => {
  afterEach(() => vi.unstubAllGlobals());
  const sender = new MetaWhatsappSender({ accessToken: 'tok', phoneNumberId: '123', apiVersion: 'v21.0', baseUrl: 'https://graph.test' });
  const msg = { to: '919876543210', template: 'booking_confirmed_v1', language: 'en', params: ['TP-1', 'Puja'] };
  const respond = (status: number, body: unknown) =>
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response(JSON.stringify(body), { status }))));

  it('posts the template payload with the bearer token and returns the message id', async () => {
    const f = vi.fn(() => Promise.resolve(new Response(JSON.stringify({ messages: [{ id: 'wamid.X' }] }), { status: 200 })));
    vi.stubGlobal('fetch', f);
    await expect(sender.sendTemplate(msg)).resolves.toEqual({ messageId: 'wamid.X' });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://graph.test/v21.0/123/messages');
    expect((init.headers as Record<string, string>)['Authorization']).toBe('Bearer tok');
    expect(JSON.parse(init.body as string)).toEqual({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: '919876543210',
      type: 'template',
      template: {
        name: 'booking_confirmed_v1',
        language: { code: 'en' },
        components: [{ type: 'body', parameters: [{ type: 'text', text: 'TP-1' }, { type: 'text', text: 'Puja' }] }],
      },
    });
  });

  it.each([
    [429, { error: { code: 4 } }, true],
    [500, {}, true],
    [400, { error: { code: 130429 } }, true],
    [400, { error: { code: 132001 } }, false],
    [400, { error: { code: 131026 } }, false],
  ])('classifies HTTP %i %j as retryable=%s', async (status, body, retryable) => {
    respond(status, body);
    await expect(sender.sendTemplate(msg)).rejects.toMatchObject({ retryable });
  });

  it('treats a rejected token as a non-retryable auth failure and a network error as retryable', async () => {
    respond(401, { error: { code: 190 } });
    await expect(sender.sendTemplate(msg)).rejects.toMatchObject({ code: 'auth', retryable: false });
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('boom'))));
    await expect(sender.sendTemplate(msg)).rejects.toMatchObject({ code: 'network', retryable: true });
  });

  it('never puts the number or token in an error', async () => {
    respond(400, { error: { code: 132001, message: 'to 919876543210 bad' } });
    const err = (await sender.sendTemplate(msg).catch((e: unknown) => e)) as WhatsappSendError;
    expect(err.message).toBe('whatsapp_132001');
    expect(JSON.stringify(err)).not.toContain('9198765');
  });
});

describe('routing and fallback', () => {
  it('opted-in + mapped: WhatsApp first, a template send, nothing on push or email', async () => {
    const t = setup();
    await t.ready();
    const id = await t.notifications.notify(t.user.id, 'booking_assigned', ASSIGNED);
    expect(await t.rows(id)).toEqual([['inapp', 'sent', null], ['whatsapp', 'queued', null]]);
    expect(t.k.queue.named('notify.deliver')).toHaveLength(1);
    await t.delivery.deliver(id!, notFinal);
    expect(await t.rows(id)).toEqual([['inapp', 'sent', null], ['whatsapp', 'sent', null]]);
    expect(t.sender.sent).toEqual([
      { to: '919876543210', template: 'booking_confirmed_v1', language: 'en', params: ['TP-ABC123', 'Griha Pravesh', expect.stringMatching(/10 Dec/)] },
    ]);
    expect(t.k.recorder.sent).toHaveLength(0);
    expect(t.k.push.sent).toHaveLength(0);
    const d = (await t.k.notificationsRepo.listDeliveries(id!))[1]!;
    expect(d).toMatchObject({ providerMessageId: 'wamid.TEST1', providerStatus: 'sent' });
  });

  it('uses the Hindi language code for a Hindi user', async () => {
    const t = setup({ locale: 'hi' });
    await t.ready();
    const id = await t.notifications.notify(t.user.id, 'booking_completed', REF);
    await t.delivery.deliver(id!, notFinal);
    expect(t.sender.sent[0]).toMatchObject({ template: 'booking_done_v1', language: 'hi', params: ['TP-ABC123'] });
  });

  it('sends the English template to a regional-language user', async () => {
    const t = setup({ locale: 'te' });
    await t.ready();
    const id = await t.notifications.notify(t.user.id, 'booking_completed', REF);
    await t.delivery.deliver(id!, notFinal);
    expect(t.sender.sent[0]).toMatchObject({ template: 'booking_done_v1', language: 'en_IN' });
  });

  it('sends once even if the job is delivered twice', async () => {
    const t = setup();
    await t.ready();
    const id = await t.notifications.notify(t.user.id, 'booking_completed', REF);
    await t.delivery.deliver(id!, notFinal);
    await t.delivery.deliver(id!, notFinal);
    expect(t.sender.sent).toHaveLength(1);
  });

  it.each([
    ['not opted in', { optIn: false }],
    ['channel disabled', { enabled: false }],
    ['phone not OTP-verified', { verified: false }],
  ])('%s: the usual channel is used and WhatsApp is never queued', async (_name, opts) => {
    const t = setup(opts);
    await t.ready();
    const id = await t.notifications.notify(t.user.id, 'booking_completed', REF);
    expect(await t.rows(id)).toEqual([['inapp', 'sent', null], ['email', 'queued', null]]);
    await t.delivery.deliver(id!, notFinal);
    expect(t.sender.sent).toHaveLength(0);
    expect(t.k.recorder.sent).toHaveLength(1);
  });

  it('an unmapped template never goes to WhatsApp, and a pandit-audience copy is not eligible', async () => {
    const t = setup();
    await t.ready();
    const unmapped = await t.notifications.notify(t.user.id, 'review_request', REF);
    expect(await t.rows(unmapped)).toEqual([['inapp', 'sent', null], ['email', 'queued', null]]);
    const pandit = await t.notifications.notify(t.user.id, 'booking_assigned', { ...ASSIGNED, audience: 'pandit' });
    expect((await t.rows(pandit)).map((r) => r[0])).not.toContain('whatsapp');
  });

  it('consent revoked between queueing and sending: skipped (no_consent), falls back to email', async () => {
    const t = setup();
    await t.ready();
    const id = await t.notifications.notify(t.user.id, 'booking_completed', REF);
    await t.consent.optOut(t.user.id, 'whatsapp_reply');
    await t.delivery.deliver(id!, notFinal);
    expect(await t.rows(id)).toEqual([['inapp', 'sent', null], ['whatsapp', 'skipped', 'no_consent'], ['email', 'sent', null]]);
    expect(t.sender.sent).toHaveLength(0);
  });

  it('a non-retryable failure falls back at once', async () => {
    const t = setup();
    await t.ready();
    t.sender.failures = [new WhatsappSendError('131026', false)];
    const id = await t.notifications.notify(t.user.id, 'booking_completed', REF);
    await t.delivery.deliver(id!, notFinal);
    expect(await t.rows(id)).toEqual([['inapp', 'sent', null], ['whatsapp', 'failed', 'whatsapp_131026'], ['email', 'sent', null]]);
  });

  it('a retryable failure keeps the row queued and throws; the final attempt fails it and falls back', async () => {
    const t = setup();
    await t.ready();
    t.sender.failures = [new WhatsappSendError('4', true), new WhatsappSendError('4', true)];
    const id = await t.notifications.notify(t.user.id, 'booking_completed', REF);
    await expect(t.delivery.deliver(id!, notFinal)).rejects.toThrow('whatsapp_4');
    // The last error is noted on the still-queued row.
    expect(await t.rows(id)).toEqual([['inapp', 'sent', null], ['whatsapp', 'queued', 'whatsapp_4']]);
    expect(t.k.recorder.sent).toHaveLength(0);
    await t.delivery.deliver(id!, final);
    expect(await t.rows(id)).toEqual([['inapp', 'sent', null], ['whatsapp', 'failed', 'whatsapp_4'], ['email', 'sent', null]]);
    expect(t.k.recorder.sent).toHaveLength(1);
  });

  it('a retry that then succeeds sends on WhatsApp only', async () => {
    const t = setup();
    await t.ready();
    t.sender.failures = [new WhatsappSendError('4', true)];
    const id = await t.notifications.notify(t.user.id, 'booking_completed', REF);
    await expect(t.delivery.deliver(id!, notFinal)).rejects.toThrow();
    await t.delivery.deliver(id!, notFinal);
    expect(await t.rows(id)).toEqual([['inapp', 'sent', null], ['whatsapp', 'sent', null]]);
    expect(t.k.recorder.sent).toHaveLength(0);
  });

  it('a missing template parameter is skipped (never sent half-filled) and falls back', async () => {
    const t = setup();
    await t.ready();
    const id = await t.notifications.notify(t.user.id, 'pandit_arrived', { ...REF, panditFirstName: null });
    await t.delivery.deliver(id!, notFinal);
    expect(await t.rows(id)).toEqual([
      ['inapp', 'sent', null],
      ['whatsapp', 'skipped', 'missing_param:panditFirstName'],
      ['push', 'skipped', 'no_token'],
      ['email', 'sent', null],
    ]);
  });

  it('an urgent notification falls back to push, then email (the existing ladder)', async () => {
    const t = setup();
    await t.ready();
    t.sender.failures = [new WhatsappSendError('132001', false)];
    const id = await t.notifications.notify(t.user.id, 'pandit_arrived', { ...REF, panditFirstName: 'Ramesh' });
    await t.k.notificationsRepo.upsertPushToken(t.user.id, 'fcm-token-000000000000000000001', 'ua', t.k.clock(), 10);
    await t.delivery.deliver(id!, notFinal);
    expect(await t.rows(id)).toEqual([['inapp', 'sent', null], ['whatsapp', 'failed', 'whatsapp_132001'], ['push', 'sent', null]]);
  });
});

describe('consent', () => {
  it('opt-in needs an enabled channel and an OTP-verified phone; opt-out always works; every change is an event', async () => {
    const t = setup({ optIn: false });
    const me = (await t.k.identity.users.findById(t.user.id))!;
    expect(await t.consent.view(me)).toMatchObject({ available: true, hasVerifiedPhone: true, status: 'none' });
    expect(await t.consent.optIn(me, 'app')).toBe('changed');
    expect(await t.consent.optIn(me, 'app')).toBe('unchanged');
    expect(await t.consent.optOut(t.user.id, 'app')).toBe('changed');
    expect(t.waRepo.events.map((e) => e.status)).toEqual(['opted_in', 'opted_out']);

    const unverified = setup({ verified: false, optIn: false });
    const u = (await unverified.k.identity.users.findById(unverified.user.id))!;
    expect(await unverified.consent.optIn(u, 'app')).toBe('no_verified_phone');

    const off = setup({ enabled: false, optIn: false });
    const o = (await off.k.identity.users.findById(off.user.id))!;
    expect(await off.consent.optIn(o, 'app')).toBe('unavailable');
    expect(await off.consent.optOut(off.user.id, 'whatsapp_reply')).toBe('changed');
  });
});

describe('webhook', () => {
  const sign = (body: string, secret = SECRET) => `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;
  const status = (id: string, s: string, ts = 1_700_000_000, extra: object = {}) => ({
    entry: [{ changes: [{ value: { statuses: [{ id, status: s, timestamp: String(ts), ...extra }] } }] }],
  });
  const reply = (from: string, text: string) => ({
    entry: [{ changes: [{ value: { messages: [{ from, type: 'text', text: { body: text } }] } }] }],
  });
  const post = (t: ReturnType<typeof setup>, payload: unknown, signature?: string) => {
    const raw = Buffer.from(JSON.stringify(payload));
    return t.webhook.receive(raw, signature ?? sign(raw.toString()));
  };

  it('rejects a missing, wrong or malformed signature and a non-buffer / empty / non-JSON body', async () => {
    const t = setup();
    const raw = Buffer.from(JSON.stringify(status('x', 'sent')));
    await expect(t.webhook.receive(raw, undefined)).rejects.toMatchObject({ response: { code: 'WHATSAPP_WEBHOOK_SIGNATURE_INVALID' } });
    await expect(t.webhook.receive(raw, sign(raw.toString(), 'other'))).rejects.toMatchObject({ status: 401 });
    await expect(t.webhook.receive(raw, 'sha256=zz')).rejects.toMatchObject({ status: 401 });
    await expect(t.webhook.receive({ a: 1 }, sign('x'))).rejects.toMatchObject({ response: { code: 'WHATSAPP_WEBHOOK_PAYLOAD_INVALID' } });
    await expect(t.webhook.receive(Buffer.alloc(0), sign(''))).rejects.toMatchObject({ status: 400 });
    const junk = Buffer.from('not json');
    await expect(t.webhook.receive(junk, sign('not json'))).rejects.toMatchObject({ status: 400 });
  });

  it('refuses everything when no app secret is configured', async () => {
    const t = setup();
    t.settings.appSecret = undefined;
    const raw = Buffer.from('{}');
    await expect(t.webhook.receive(raw, sign('{}'))).rejects.toMatchObject({ status: 401 });
  });

  it('records delivery statuses monotonically and ignores unknown ids and out-of-order sends', async () => {
    const t = setup();
    await t.ready();
    const id = await t.notifications.notify(t.user.id, 'booking_completed', REF);
    await t.delivery.deliver(id!, notFinal);
    const wa = async () => (await t.k.notificationsRepo.listDeliveries(id!)).find((d) => d.channel === 'whatsapp')!;
    expect(await post(t, status('wamid.TEST1', 'delivered'))).toMatchObject({ statuses: 1 });
    expect((await wa()).providerStatus).toBe('delivered');
    await post(t, status('wamid.TEST1', 'sent')); // late
    expect((await wa()).providerStatus).toBe('delivered');
    await post(t, status('wamid.TEST1', 'read'));
    expect((await wa()).providerStatus).toBe('read');
    expect(await post(t, status('wamid.UNKNOWN', 'read'))).toMatchObject({ statuses: 0 });
    expect(await post(t, status('wamid.TEST1', 'deleted'))).toMatchObject({ statuses: 0 });
  });

  it('a failed status marks the delivery failed with the Meta code', async () => {
    const t = setup();
    await t.ready();
    const id = await t.notifications.notify(t.user.id, 'booking_completed', REF);
    await t.delivery.deliver(id!, notFinal);
    await post(t, status('wamid.TEST1', 'failed', 1_700_000_000, { errors: [{ code: 131026 }] }));
    const d = (await t.k.notificationsRepo.listDeliveries(id!)).find((x) => x.channel === 'whatsapp')!;
    expect(d).toMatchObject({ status: 'failed', error: 'whatsapp_131026', providerStatus: 'failed' });
  });

  it('STOP (any case, punctuation, Hindi) revokes consent; later notifications use email', async () => {
    for (const word of ['STOP', ' Stop! ', 'unsubscribe', 'बंद']) {
      const t = setup();
      await t.ready();
      expect(await post(t, reply('919876543210', word))).toMatchObject({ optOuts: 1 });
      expect((await t.waRepo.getConsent(t.user.id))!).toMatchObject({ status: 'opted_out', source: 'whatsapp_reply' });
      const id = await t.notifications.notify(t.user.id, 'booking_completed', REF);
      expect(await t.rows(id)).toEqual([['inapp', 'sent', null], ['email', 'queued', null]]);
    }
  });

  it('START opts a verified user back in; other text, unknown numbers and ambiguous numbers change nothing', async () => {
    const t = setup({ optIn: false });
    expect(await post(t, reply('919876543210', 'hello'))).toMatchObject({ optIns: 0, optOuts: 0 });
    expect(await post(t, reply('919000000000', 'STOP'))).toMatchObject({ optOuts: 0 });
    expect(await post(t, reply('919876543210', 'START'))).toMatchObject({ optIns: 1 });
    expect((await t.waRepo.getConsent(t.user.id))!.status).toBe('opted_in');
    t.waRepo.phones.set(t.k.crypto.phoneHash(PHONE), [t.user.id, 'other-user']);
    expect(await post(t, reply('919876543210', 'STOP'))).toMatchObject({ optOuts: 0 });
    expect((await t.waRepo.getConsent(t.user.id))!.status).toBe('opted_in');
  });

  it('START from an unverified phone does not opt in', async () => {
    const t = setup({ verified: false, optIn: false });
    expect(await post(t, reply('919876543210', 'START'))).toMatchObject({ optIns: 0 });
    expect(await t.waRepo.getConsent(t.user.id)).toBeNull();
  });

  it('the GET handshake echoes the challenge only for the right token and mode', () => {
    const t = setup();
    expect(t.webhook.verifyChallenge('subscribe', 'verify-me', '1158201444')).toBe('1158201444');
    expect(() => t.webhook.verifyChallenge('subscribe', 'wrong', 'c')).toThrow();
    expect(() => t.webhook.verifyChallenge('unsubscribe', 'verify-me', 'c')).toThrow();
    const off = setup({ enabled: false });
    expect(() => off.webhook.verifyChallenge('subscribe', 'verify-me', 'c')).toThrow();
  });
});

// Keep the kit type referenced so a signature change in the shared kit fails here, not silently.
export type _Kit = DispatchKit;
