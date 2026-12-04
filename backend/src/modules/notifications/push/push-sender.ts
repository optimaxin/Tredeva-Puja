import { Inject, Injectable, Logger } from '@nestjs/common';
import { FirebaseAdminService } from '../../auth/firebase-admin.service.js';

export const PUSH_SENDER = Symbol('PUSH_SENDER');

export interface PushMessage {
  title: string;
  body: string;
  /** FCM data values must be strings. Never put message text, OTPs or addresses here. */
  data: Record<string, string>;
}

export interface PushResult {
  sent: number;
  failed: number;
  /** Tokens FCM says are gone (unregistered / invalid): the caller deletes them. */
  invalidTokens: string[];
  error?: string;
}

/** Web push behind one interface (FCM today). */
export interface PushSender {
  /** False when no credentials exist (dev): every send is skipped, never an error. */
  readonly configured: boolean;
  send(tokens: string[], message: PushMessage): Promise<PushResult>;
}

const DEAD_TOKEN_CODES = new Set([
  'messaging/registration-token-not-registered',
  'messaging/invalid-registration-token',
  'messaging/invalid-argument',
]);

@Injectable()
export class FcmPushSender implements PushSender {
  private readonly logger = new Logger('Push');

  constructor(@Inject(FirebaseAdminService) private readonly firebase: FirebaseAdminService) {}

  get configured(): boolean {
    return this.firebase.messaging() !== null;
  }

  async send(tokens: string[], message: PushMessage): Promise<PushResult> {
    const messaging = this.firebase.messaging();
    if (!messaging || tokens.length === 0) return { sent: 0, failed: 0, invalidTokens: [] };
    try {
      const res = await messaging.sendEachForMulticast({
        tokens,
        notification: { title: message.title, body: message.body },
        data: message.data,
        webpush: { headers: { Urgency: 'high', TTL: '120' } },
        // Raw FCM/APNs tokens from the mobile apps (Phase 11).
        android: { priority: 'high', ttl: 120_000 },
        apns: { headers: { 'apns-priority': '10' } },
      });
      const invalidTokens: string[] = [];
      res.responses.forEach((r, i) => {
        const code = (r.error as { code?: string } | undefined)?.code;
        if (!r.success && code && DEAD_TOKEN_CODES.has(code)) invalidTokens.push(tokens[i]!);
      });
      return { sent: res.successCount, failed: res.failureCount, invalidTokens };
    } catch (err) {
      // Never log tokens or message text.
      const code = (err as { code?: string }).code ?? 'push_error';
      this.logger.warn(`FCM send failed: ${code}`);
      return { sent: 0, failed: tokens.length, invalidTokens: [], error: code };
    }
  }
}

export const EXPO_TOKEN_RE = /^Expo(nent)?PushToken\[[^\]]+\]$/;
const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';
const EXPO_BATCH = 100;

type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

interface ExpoTicket {
  status: 'ok' | 'error';
  message?: string;
  details?: { error?: string };
}

/**
 * Expo push service for the mobile apps. UNVERIFIED against real devices/tokens: the request/response shapes follow
 * Expo's documented send API (tickets in request order, `DeviceNotRegistered` = dead token). Receipts are not polled:
 * a token that dies after the ticket is accepted is caught on the next send.
 */
export class ExpoPushSender implements PushSender {
  private readonly logger = new Logger('ExpoPush');

  constructor(
    private readonly opts: { enabled: boolean; accessToken?: string },
    private readonly fetchFn: FetchLike = (url, init) => fetch(url, init),
  ) {}

  get configured(): boolean {
    return this.opts.enabled;
  }

  async send(tokens: string[], message: PushMessage): Promise<PushResult> {
    const out: PushResult = { sent: 0, failed: 0, invalidTokens: [] };
    if (!this.opts.enabled || tokens.length === 0) return out;
    for (let i = 0; i < tokens.length; i += EXPO_BATCH) {
      const chunk = tokens.slice(i, i + EXPO_BATCH);
      try {
        const res = await this.fetchFn(EXPO_PUSH_URL, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            accept: 'application/json',
            ...(this.opts.accessToken ? { authorization: `Bearer ${this.opts.accessToken}` } : {}),
          },
          body: JSON.stringify(
            chunk.map((to) => ({
              to,
              title: message.title,
              body: message.body,
              data: message.data,
              priority: 'high',
              sound: 'default',
              channelId: 'default',
              ttl: 120,
            })),
          ),
        });
        if (!res.ok) {
          out.failed += chunk.length;
          out.error = `expo_http_${res.status}`;
          continue;
        }
        const tickets = ((await res.json()) as { data?: ExpoTicket[] }).data ?? [];
        chunk.forEach((token, j) => {
          const t = tickets[j];
          if (t?.status === 'ok') out.sent += 1;
          else {
            out.failed += 1;
            if (t?.details?.error === 'DeviceNotRegistered') out.invalidTokens.push(token);
          }
        });
      } catch (err) {
        // Never log tokens or message text.
        this.logger.warn(`Expo send failed: ${(err as Error).name}`);
        out.failed += chunk.length;
        out.error = 'expo_error';
      }
    }
    return out;
  }
}

/** Sends each token through the right provider: Expo tokens to Expo, everything else (web, raw FCM) to FCM. */
export class RoutingPushSender implements PushSender {
  constructor(
    private readonly fcm: PushSender,
    private readonly expo: PushSender,
  ) {}

  get configured(): boolean {
    return this.fcm.configured || this.expo.configured;
  }

  async send(tokens: string[], message: PushMessage): Promise<PushResult> {
    const expoTokens = tokens.filter((t) => EXPO_TOKEN_RE.test(t));
    const fcmTokens = tokens.filter((t) => !EXPO_TOKEN_RE.test(t));
    const results = await Promise.all([
      fcmTokens.length ? this.fcm.send(fcmTokens, message) : null,
      expoTokens.length ? this.expo.send(expoTokens, message) : null,
    ]);
    const parts = results.filter((r): r is PushResult => r !== null);
    const sent = parts.reduce((n, r) => n + r.sent, 0);
    const errors = parts.map((r) => r.error).filter((e): e is string => Boolean(e));
    return {
      sent,
      failed: parts.reduce((n, r) => n + r.failed, 0),
      invalidTokens: parts.flatMap((r) => r.invalidTokens),
      // An error is only worth surfacing when nothing got through (it drives the urgent-push email fallback).
      ...(sent === 0 && errors[0] ? { error: errors[0] } : {}),
    };
  }
}

/** Records pushes instead of sending them (tests). */
export class RecordingPushSender implements PushSender {
  configured = true;
  readonly sent: { tokens: string[]; message: PushMessage }[] = [];
  /** Tokens reported as dead. */
  dead = new Set<string>();
  /** Make every send fail with this error. */
  failWith: string | null = null;

  send(tokens: string[], message: PushMessage): Promise<PushResult> {
    if (this.failWith) {
      return Promise.resolve({ sent: 0, failed: tokens.length, invalidTokens: [], error: this.failWith });
    }
    const live = tokens.filter((t) => !this.dead.has(t));
    this.sent.push({ tokens: live, message });
    return Promise.resolve({
      sent: live.length,
      failed: tokens.length - live.length,
      invalidTokens: tokens.filter((t) => this.dead.has(t)),
    });
  }
}
