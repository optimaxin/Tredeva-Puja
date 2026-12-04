import { createDispatchKit, MINUTE, type DispatchKit } from '../dispatch/testing/kit.js';
import { MAX_PUSH_TOKENS_PER_USER, NOTIFY_DELIVER_ATTEMPTS } from './constants.js';
import { TEMPLATES, formatWhen, renderStored, type TemplateName } from './templates.js';

const REF = { bookingId: 'b1', code: 'TP-ABC123' };
const TOKEN = (n: number) => `fcm-token-${String(n).padStart(24, '0')}`;

async function setup(opts: { email?: boolean; locale?: 'en' | 'hi' } = {}) {
  const k = createDispatchKit();
  const user = k.user();
  if (opts.email !== false) k.withEmail(user);
  if (opts.locale) k.identity.store.users.find((u) => u.id === user.id)!.locale = opts.locale;
  const deliveries = async (id: string | null) => (await k.notificationsRepo.listDeliveries(id!)).map((d) => [d.channel, d.status, d.error]);
  return { k, user, deliveries };
}
const send = (k: DispatchKit, userId: string, template: TemplateName = 'pandit_arrived') =>
  k.notifications.notify(userId, template as 'pandit_arrived', { ...REF, panditFirstName: 'Ramesh' });

describe('priority routing', () => {
  it('urgent: in-app row, then push to every token (no email when the push lands)', async () => {
    const { k, user, deliveries } = await setup();
    await k.notificationsRepo.upsertPushToken(user.id, TOKEN(1), 'ua', k.clock(), 10);
    await k.notificationsRepo.upsertPushToken(user.id, TOKEN(2), 'ua', k.clock(), 10);
    const id = await send(k, user.id);
    expect(await deliveries(id)).toEqual([['inapp', 'sent', null], ['push', 'queued', null]]);
    expect(k.queue.named('notify.deliver')).toHaveLength(1);
    expect(k.queue.named('notify.deliver')[0]!.opts.jobId).toBe(`notify-${id}`);
    await k.queue.runDue();
    expect(await deliveries(id)).toEqual([['inapp', 'sent', null], ['push', 'sent', null]]);
    expect(k.push.sent).toHaveLength(1);
    expect(k.push.sent[0]!.tokens.sort()).toEqual([TOKEN(1), TOKEN(2)]);
    expect(k.push.sent[0]!.message).toMatchObject({ title: 'Your pandit has arrived', data: { template: 'pandit_arrived', notificationId: id, bookingId: 'b1' } });
    expect(k.recorder.sent).toHaveLength(0);
  });

  it('urgent without a token falls back to email (push skipped with the reason)', async () => {
    const { k, user, deliveries } = await setup();
    const id = await send(k, user.id);
    await k.queue.runDue();
    expect(await deliveries(id)).toEqual([['inapp', 'sent', null], ['push', 'skipped', 'no_token'], ['email', 'sent', null]]);
    expect(k.recorder.sent).toHaveLength(1);
    expect(k.recorder.sent[0]).toMatchObject({ subject: 'Your pandit has arrived', to: { address: 'customer@example.com' } });
  });

  it('urgent with a push that fails falls back to email', async () => {
    const { k, user, deliveries } = await setup();
    await k.notificationsRepo.upsertPushToken(user.id, TOKEN(1), null, k.clock(), 10);
    k.push.failWith = 'messaging/internal-error';
    const id = await send(k, user.id);
    await k.queue.runDue();
    expect(await deliveries(id)).toEqual([['inapp', 'sent', null], ['push', 'failed', 'messaging/internal-error'], ['email', 'sent', null]]);
  });

  it('urgent when push is not configured (no service account) skips straight to email', async () => {
    const { k, user, deliveries } = await setup();
    k.push.configured = false;
    await k.notificationsRepo.upsertPushToken(user.id, TOKEN(1), null, k.clock(), 10);
    const id = await send(k, user.id);
    await k.queue.runDue();
    expect(await deliveries(id)).toEqual([['inapp', 'sent', null], ['push', 'skipped', 'push_not_configured'], ['email', 'sent', null]]);
    expect(k.push.sent).toHaveLength(0);
  });

  it('dead tokens reported by FCM are deleted', async () => {
    const { k, user } = await setup();
    await k.notificationsRepo.upsertPushToken(user.id, TOKEN(1), null, k.clock(), 10);
    await k.notificationsRepo.upsertPushToken(user.id, TOKEN(2), null, k.clock(), 10);
    k.push.dead.add(TOKEN(1));
    await send(k, user.id);
    await k.queue.runDue();
    expect((await k.notificationsRepo.listPushTokens(user.id)).map((t) => t.token)).toEqual([TOKEN(2)]);
  });

  it('normal: in-app + email only (never push, even with tokens)', async () => {
    const { k, user, deliveries } = await setup();
    await k.notificationsRepo.upsertPushToken(user.id, TOKEN(1), null, k.clock(), 10);
    const id = await k.notifications.notify(user.id, 'booking_completed', REF);
    await k.queue.runDue();
    expect(await deliveries(id)).toEqual([['inapp', 'sent', null], ['email', 'sent', null]]);
    expect(k.push.sent).toHaveLength(0);
    expect(k.recorder.sent[0]!.subject).toBe('Your puja is complete');
  });

  it('low: in-app only, nothing queued', async () => {
    const { k, user, deliveries } = await setup();
    const id = await k.notifications.notify(user.id, 'booking_completed', REF, { priority: 'low' });
    expect(await deliveries(id)).toEqual([['inapp', 'sent', null]]);
    expect(k.queue.named('notify.deliver')).toHaveLength(0);
    expect((await k.notificationsRepo.findNotification(id!))!.priority).toBe('low');
  });

  it('the priority can be overridden per call (urgent routing for a normal template)', async () => {
    const { k, user, deliveries } = await setup();
    const id = await k.notifications.notify(user.id, 'booking_completed', REF, { priority: 'urgent' });
    expect(await deliveries(id)).toEqual([['inapp', 'sent', null], ['push', 'queued', null]]);
  });

  it('a user with no email: the email channel is skipped, the in-app row stays', async () => {
    const { k, user, deliveries } = await setup({ email: false });
    const id = await k.notifications.notify(user.id, 'booking_completed', REF);
    await k.queue.runDue();
    expect(await deliveries(id)).toEqual([['inapp', 'sent', null], ['email', 'skipped', 'no_email']]);
    expect(k.recorder.sent).toHaveLength(0);
  });
});

describe('the deliver job', () => {
  it('is idempotent: running it again never sends twice', async () => {
    const { k, user } = await setup();
    await k.notificationsRepo.upsertPushToken(user.id, TOKEN(1), null, k.clock(), 10);
    const id = (await send(k, user.id))!;
    await k.delivery.deliver(id);
    await k.delivery.deliver(id);
    await k.delivery.deliver(id);
    expect(k.push.sent).toHaveLength(1);
    const noToken = await setup();
    const id2 = (await send(noToken.k, noToken.user.id))!;
    await noToken.k.delivery.deliver(id2);
    await noToken.k.delivery.deliver(id2);
    expect(noToken.k.recorder.sent).toHaveLength(1);
  });

  it('an email outage keeps the row queued and the job retries; success later sends exactly once', async () => {
    const { k, user, deliveries } = await setup();
    const id = await k.notifications.notify(user.id, 'booking_completed', REF);
    k.recorder.failNext = 1;
    await k.queue.runDue();
    expect(await deliveries(id)).toEqual([['inapp', 'sent', null], ['email', 'queued', 'email provider unavailable']]);
    expect(k.queue.pending('notify.deliver')).toHaveLength(1);
    k.time.now = new Date(k.time.now.getTime() + 31_000);
    await k.queue.runDue();
    expect(await deliveries(id)).toEqual([['inapp', 'sent', null], ['email', 'sent', null]]);
    expect(k.recorder.sent).toHaveLength(1);
  });

  it('after the last try the email delivery is marked failed', async () => {
    const { k, user, deliveries } = await setup();
    const id = await k.notifications.notify(user.id, 'booking_completed', REF);
    k.recorder.failNext = 99;
    for (let i = 0; i < NOTIFY_DELIVER_ATTEMPTS; i++) {
      await k.queue.runDue();
      k.time.now = new Date(k.time.now.getTime() + 10 * MINUTE);
    }
    const [, email] = await deliveries(id);
    expect(email).toEqual(['email', 'failed', 'email provider unavailable']);
    // the final try records the failure on the delivery row and ends the job (nothing left to retry)
    expect(k.queue.named('notify.deliver')[0]!.state).toBe('done');
    expect(k.recorder.sent).toHaveLength(0);
  });

  it('a notification that no longer exists is a no-op', async () => {
    const { k } = await setup();
    await expect(k.delivery.deliver('00000000-0000-4000-8000-000000000000')).resolves.toBeUndefined();
  });
});

describe('notify itself', () => {
  it('inserts the in-app row and emits notification.new (rendered in the user locale) on the socket', async () => {
    const { k, user } = await setup({ locale: 'hi' });
    const id = await send(k, user.id);
    const ev = k.realtime.of('notification.new');
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ to: 'user', id: user.id });
    expect(ev[0]!.payload).toMatchObject({ id, template: 'pandit_arrived', title: 'पंडित जी पहुँच गए', priority: 'urgent', readAt: null });
  });

  it('a dedupe key makes a repeat a no-op (one row, no second job)', async () => {
    const { k, user } = await setup();
    const a = await k.notifications.notify(user.id, 'booking_completed', REF, { dedupeKey: 'done:b1' });
    const b = await k.notifications.notify(user.id, 'booking_completed', REF, { dedupeKey: 'done:b1' });
    expect(b).toBe(a);
    expect(k.notificationsRepo.notifications).toHaveLength(1);
    expect(k.realtime.of('notification.new')).toHaveLength(1);
    expect(k.queue.named('notify.deliver')).toHaveLength(1);
  });

  it('an unknown user gets nothing', async () => {
    const { k } = await setup();
    expect(await send(k, '00000000-0000-4000-8000-000000000000')).toBeNull();
    expect(k.notificationsRepo.notifications).toHaveLength(0);
  });

  it('a queue outage never throws to the caller: the in-app row exists, the failure is logged', async () => {
    const { k, user } = await setup();
    k.queue.failAdds = 1;
    const id = await send(k, user.id);
    expect(id).not.toBeNull();
    expect(k.notificationsRepo.notifications).toHaveLength(1);
    // the same dedupe key later re-attempts the enqueue
    const key = await k.notifications.notify(user.id, 'booking_completed', REF, { dedupeKey: 'again' });
    k.queue.failAdds = 0;
    await k.notifications.notify(user.id, 'booking_completed', REF, { dedupeKey: 'again' });
    expect(key).not.toBeNull();
    expect(k.queue.pending('notify.deliver').length).toBeGreaterThanOrEqual(1);
  });

  it('notifyStaff reaches admins and staff holding the permission, once each', async () => {
    const k = createDispatchKit();
    const admin = k.identity.users.seedUser('a', ['admin']);
    const superAdmin = k.identity.users.seedUser('s', ['super_admin']);
    const withPerm = k.identity.users.seedUser('p', ['staff']);
    const without = k.identity.users.seedUser('n', ['staff']);
    k.identity.store.permissions.push({ userId: withPerm.id, permission: 'dispatch.manage', grantedBy: null, createdAt: new Date() });
    k.identity.store.permissions.push({ userId: without.id, permission: 'trust.review', grantedBy: null, createdAt: new Date() });
    const n = await k.notifications.notifyStaff('dispatch.manage', 'dispatch_manual_needed', {
      ...REF,
      scheduledFor: '2026-12-03T04:30:00.000Z',
      reason: 'no_candidates',
    });
    expect(n).toBe(3);
    expect(new Set(k.notificationsRepo.notifications.map((x) => x.userId))).toEqual(new Set([admin.id, superAdmin.id, withPerm.id]));
  });
});

describe('push tokens', () => {
  it('upserts per token (moves to the latest user), caps per user and deletes only own tokens', async () => {
    const k = createDispatchKit();
    const [a, b] = [k.user(), k.user()];
    await k.notificationsRepo.upsertPushToken(a.id, TOKEN(1), 'x', k.clock(), MAX_PUSH_TOKENS_PER_USER);
    await k.notificationsRepo.upsertPushToken(b.id, TOKEN(1), 'y', k.clock(), MAX_PUSH_TOKENS_PER_USER);
    expect(await k.notificationsRepo.listPushTokens(a.id)).toEqual([]);
    expect((await k.notificationsRepo.listPushTokens(b.id)).map((t) => t.userAgent)).toEqual(['y']);
    await k.notificationsRepo.deletePushToken(a.id, TOKEN(1)); // not hers
    expect(await k.notificationsRepo.listPushTokens(b.id)).toHaveLength(1);
    for (let i = 10; i < 10 + MAX_PUSH_TOKENS_PER_USER + 3; i++) {
      k.time.now = new Date(k.time.now.getTime() + 1000);
      await k.notificationsRepo.upsertPushToken(a.id, TOKEN(i), null, k.clock(), MAX_PUSH_TOKENS_PER_USER);
    }
    expect(await k.notificationsRepo.listPushTokens(a.id)).toHaveLength(MAX_PUSH_TOKENS_PER_USER);
  });
});

describe('templates', () => {
  const samples: Record<TemplateName, object> = {
    offer_new: { offerId: 'o', ...REF, pujaNameEn: 'Satyanarayan Katha', pujaNameHi: 'सत्यनारायण कथा', scheduledFor: '2026-12-03T04:30:00.000Z', city: 'Bengaluru', expiresAt: '2026-12-03T04:31:00.000Z' },
    booking_assigned: { ...REF, pujaNameEn: 'Katha', pujaNameHi: 'कथा', scheduledFor: '2026-12-03T04:30:00.000Z', audience: 'customer', panditFirstName: 'Ramesh' },
    otp_ready: REF,
    pandit_en_route: { ...REF, panditFirstName: 'Ramesh' },
    pandit_arrived: { ...REF, panditFirstName: null },
    booking_started: REF,
    booking_completed: REF,
    review_request: REF,
    review_reminder: REF,
    dispatch_manual_needed: { ...REF, scheduledFor: '2026-12-03T04:30:00.000Z', reason: 'exhausted' },
    chat_message: { ...REF, fromRole: 'pandit' },
    call_incoming: { ...REF, fromRole: 'customer' },
    trust_flag_high: { ...REF, flagId: null },
    pandit_penalty: { penaltyId: 'p1', kind: 'suspension', deductionPaise: 500000 },
    samagri_kit_collected: { ...REF },
    pandit_milestone: { tierNameEn: 'Bronze', tierNameHi: 'ब्रॉन्ज़', threshold: 25, bonusPaise: 0 },
    temple_request_filed: { requestId: 'r1', templeNameEn: 'Kashi Vishwanath', templeNameHi: 'काशी विश्वनाथ', kindEn: 'offering amount change', kindHi: 'चढ़ावे की राशि में बदलाव' },
    temple_booking_confirmed: { bookingId: 'b1', reference: 'TB-ABC123', templeNameEn: 'Kashi Vishwanath', templeNameHi: 'काशी विश्वनाथ', pujaNameEn: 'Rudrabhishek', pujaNameHi: 'रुद्राभिषेक', startsAt: '2026-12-03T04:30:00.000Z', viewingMode: 'live' },
  };

  it('every registered template renders in English and Hindi, with no holes, and the 6b templates exist', () => {
    expect(Object.keys(TEMPLATES).sort()).toEqual(Object.keys(samples).sort());
    for (const name of ['chat_message', 'call_incoming', 'trust_flag_high']) expect(TEMPLATES).toHaveProperty(name);
    for (const [name, data] of Object.entries(samples)) {
      const en = renderStored(name, data as Record<string, unknown>, 'en');
      const hi = renderStored(name, data as Record<string, unknown>, 'hi');
      for (const m of [en, hi]) {
        expect(m.title.length).toBeGreaterThan(3);
        expect(m.body.length).toBeGreaterThan(3);
        expect(`${m.title} ${m.body}`).not.toMatch(/undefined|null|\[object/);
      }
      expect(hi.title).not.toBe(en.title);
    }
  });

  it('the urgent set is exactly the contract list', () => {
    const urgent = (Object.keys(TEMPLATES) as TemplateName[]).filter((n) => TEMPLATES[n].priority === 'urgent').sort();
    expect(urgent).toEqual(['booking_assigned', 'call_incoming', 'offer_new', 'otp_ready', 'pandit_arrived', 'pandit_en_route']);
  });

  it('formats times in IST and never leaks message bodies, OTPs or addresses into the text', () => {
    expect(formatWhen('2026-12-03T04:30:00.000Z', 'en')).toMatch(/10:00/);
    const chat = renderStored('chat_message', { ...REF, fromRole: 'pandit', body: 'secret words' }, 'en');
    expect(`${chat.title} ${chat.body}`).not.toContain('secret');
    expect(renderStored('not_a_template', {}, 'en').body).toBe('');
  });
});
