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
