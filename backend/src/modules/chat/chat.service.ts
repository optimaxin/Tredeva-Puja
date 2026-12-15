import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import * as Sentry from '@sentry/node';
import { PII_CRYPTO, PII_FIELDS, type PiiCrypto } from '../../common/crypto/pii-crypto.js';
import { buildPage, parsePageQuery, type Page } from '../../common/pagination/index.js';
import type { AuthUser } from '../auth/auth.types.js';
import { BOOKING_CLOCK, systemClock, type Clock } from '../bookings/clock.js';
import {
  BOOKINGS_REPOSITORY,
  type BookingsRepository,
} from '../bookings/repositories/bookings.repository.js';
import type { BookingRecord } from '../bookings/repositories/records.js';
import { BookingAccessService, type BookingAccess } from '../realtime/booking-access.service.js';
import { REALTIME_KV, type RealtimeKv } from '../realtime/kv/realtime-kv.js';
import { NOTIFIER, type Notifier } from '../realtime/notifier.js';
import { PANDIT_DIRECTORY, type PanditDirectory } from '../realtime/pandit-directory.js';
import { RateLimiter } from '../realtime/rate-limiter.js';
import { SERVER_EVENT } from '../realtime/realtime.constants.js';
import { RealtimeGateway } from '../realtime/realtime.gateway.js';
import { bookingRoom, userRoom } from '../realtime/realtime-publisher.js';
import {
  DISPATCH_REPOSITORY,
  type DispatchRepository,
} from '../dispatch/repositories/dispatch.repository.js';
import { TrustService } from '../trust/trust.service.js';
import { CHAT_REPOSITORY, type ChatMessageRecord, type ChatRepository } from './chat.repository.js';
import { chatWindow, purgeDueAt } from './chat-window.js';
import { detectContact, maskContact, type ContactVerdict } from './contact-detector.js';
import type { ChatMessageView, MessageListQuery, SendMessageBody } from './dto/schemas.js';
import { chatClosed, chatNotFound, chatRateLimited } from './errors.js';

export const CHAT_RATE = { max: 20, windowMs: 60_000 };
const NOTIFY_THROTTLE_MS = 10 * 60_000;
const NOTICE = {
  code: 'CONTACT_SHARING_NOT_ALLOWED',
  message: "Sharing contact details isn't allowed here. Please keep the conversation in the app.",
} as const;
/** The door code is for the pandit in person only: same code, a message that says so. */
const OTP_NOTICE = {
  code: 'CONTACT_SHARING_NOT_ALLOWED',
  message: 'Your door code is only for the pandit in person. Please never share it in a message.',
} as const;

type Party = 'customer' | 'pandit';

const isCursor = (v: Record<string, unknown>): v is { ts: string; id: string } =>
  typeof v.ts === 'string' && typeof v.id === 'string' && !Number.isNaN(Date.parse(v.ts));

/**
 * ONE service behind both the socket (`chat.send`) and the REST fallback. Persists, detects contact sharing
 * (fail-open for delivery, fail-loud via Sentry), masks per recipient, fans out to both parties' `user:` rooms and
 * nudges an offline recipient. Bodies are never logged.
 */
@Injectable()
export class ChatService {
  private readonly logger = new Logger('Chat');
  private readonly clock: Clock;

  constructor(
    @Inject(CHAT_REPOSITORY) private readonly repo: ChatRepository,
    @Inject(BOOKINGS_REPOSITORY) private readonly bookings: BookingsRepository,
    @Inject(PII_CRYPTO) private readonly crypto: PiiCrypto,
    private readonly access: BookingAccessService,
    private readonly limiter: RateLimiter,
    private readonly trust: TrustService,
    private readonly gateway: RealtimeGateway,
    @Inject(REALTIME_KV) private readonly kv: RealtimeKv,
    @Inject(NOTIFIER) private readonly notifier: Notifier,
    @Inject(PANDIT_DIRECTORY) private readonly pandits: PanditDirectory,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
    @Optional()
    @Inject(DISPATCH_REPOSITORY)
    private readonly dispatch: DispatchRepository | null = null,
  ) {
    this.clock = clock ?? systemClock;
  }

  private async participant(
    user: AuthUser,
    bookingId: string,
    expected?: Party,
  ): Promise<BookingAccess & { party: Party }> {
    const found = await this.access.resolveParticipant(user, bookingId);
    if (!found || (expected && found.party !== expected)) throw chatNotFound(expected === 'pandit');
    return found as BookingAccess & { party: Party };
  }

  // ------------------------------------------------------------------ send
  async send(
    user: AuthUser,
    bookingId: string,
    input: SendMessageBody,
    expected?: Party,
  ): Promise<ChatMessageView> {
    const { booking, party, panditUserId } = await this.participant(user, bookingId, expected);
    if (!chatWindow(booking, this.clock()).open) throw chatClosed();
    if (!(await this.limiter.allow(`chat:${user.id}`, CHAT_RATE))) throw chatRateLimited();

    const verdict = this.detect(input.body, await this.secretsFor(booking.id));
    const { message, created } = await this.repo.insert({
      bookingId,
      senderId: user.id,
      senderRole: party,
      bodyEnc: this.crypto.encrypt(PII_FIELDS.chatMessageBody, input.body),
      maskedBody: verdict.flagged ? maskContact(input.body, verdict.spans) : null,
      flagged: verdict.flagged,
      clientId: input.clientId ?? null,
      createdAt: this.clock(),
    });
    const mine = this.view(message, user.id);
    if (!created) return mine;

    const recipientId = party === 'customer' ? panditUserId : booking.customerId;
    if (verdict.flagged) await this.flag(booking, user.id, party, message.id, verdict);
    const sender: ChatMessageView = verdict.flagged
      ? { ...mine, notice: verdict.categories.includes('otp') ? OTP_NOTICE : NOTICE }
      : mine;
    this.gateway.emitToUser(user.id, SERVER_EVENT.chatMessage, sender);
    if (recipientId) {
      this.gateway.emitToUser(
        recipientId,
        SERVER_EVENT.chatMessage,
        this.view(message, recipientId),
      );
      await this.nudge(booking, recipientId, party);
    }
    return sender;
  }

  /** The booking's door OTP, which must never be typed into the chat. Fail-open: no code means only the word rules apply. */
  private async secretsFor(bookingId: string): Promise<string[]> {
    if (!this.dispatch) return [];
    try {
      const row = await this.dispatch.findOtp(bookingId);
      return row ? [this.crypto.decrypt(PII_FIELDS.bookingDoorOtp, row.otpEnc)] : [];
    } catch (err) {
      this.logger.warn(`door code lookup failed: ${(err as Error).message}`);
      return [];
    }
  }

  /** Fail-open: a detector bug never blocks delivery, but it is reported. */
  private detect(body: string, secrets: readonly string[] = []): ContactVerdict {
    try {
      return detectContact(body, secrets);
    } catch (err) {
      this.logger.error(`contact detector failed: ${(err as Error).message}`);
      Sentry.captureException(err, { tags: { component: 'contact-detector' } });
      return { flagged: false, categories: [], spans: [] };
    }
  }

  private async flag(
    booking: BookingRecord,
    userId: string,
    party: Party,
    messageId: string,
    verdict: ContactVerdict,
  ): Promise<void> {
    try {
      await this.trust.recordContactFlag({
        booking,
        userId,
        senderRole: party,
        messageId,
        categories: verdict.categories,
      });
    } catch (err) {
      this.logger.error(`trust flag failed: ${(err as Error).message}`);
      Sentry.captureException(err, { tags: { component: 'trust-flag' } });
    }
  }

  /** An offline recipient gets one `chat_message` notification per 10 minutes per booking; an online one saw the event. */
  private async nudge(booking: BookingRecord, recipientId: string, from: Party): Promise<void> {
    try {
      if (await this.gateway.isUserOnline(recipientId)) return;
      const first = await this.kv.setIfAbsent(
        `chat:nudge:${booking.id}:${recipientId}`,
        '1',
        NOTIFY_THROTTLE_MS,
      );
      if (!first) return;
      await this.notifier.chatMessage(recipientId, {
        bookingId: booking.id,
        code: booking.code,
        fromRole: from,
      });
    } catch (err) {
      this.logger.warn(`chat notification failed: ${(err as Error).message}`);
    }
  }

  // ------------------------------------------------------------------ read
  /** How `message` looks to `viewerId`: the sender sees the original, the recipient the masked text of a flagged one. */
  view(m: ChatMessageRecord, viewerId: string): ChatMessageView {
    const mine = m.senderId === viewerId;
    const purged = m.purgedAt !== null || m.bodyEnc === null;
    const masked = !mine && m.flagged && !purged;
    let body: string | null = null;
    if (!purged) {
      body = masked ? m.maskedBody : this.crypto.decrypt(PII_FIELDS.chatMessageBody, m.bodyEnc!);
    }
    return {
      id: m.id,
      bookingId: m.bookingId,
      senderRole: m.senderRole,
      body,
      flagged: m.flagged,
      masked,
      createdAt: m.createdAt.toISOString(),
      mine,
      purged,
    };
  }

  /** The newest `limit` messages (oldest first within the page); `nextCursor` loads older ones. */
  async list(
    user: AuthUser,
    bookingId: string,
    q: MessageListQuery,
    expected?: Party,
  ): Promise<Page<ChatMessageView> & { open: boolean; closesAt: string | null }> {
    const { booking } = await this.participant(user, bookingId, expected);
    const page = parsePageQuery<{ ts: string; id: string }>(q, {
      defaultLimit: 30,
      maxLimit: 100,
      validate: isCursor,
    });
    const rows = await this.repo.listNewestFirst(
      bookingId,
      page.after ? { ts: new Date(page.after.ts), id: page.after.id } : undefined,
      page.fetchLimit,
    );
    const built = buildPage(rows, page.limit, (r) => ({ ts: r.createdAt.toISOString(), id: r.id }));
    const window = chatWindow(booking, this.clock());
    return {
      items: built.items.map((m) => this.view(m, user.id)).reverse(),
      nextCursor: built.nextCursor,
      open: window.open,
      closesAt: window.closesAt?.toISOString() ?? null,
    };
  }

  // ------------------------------------------------------------------ lifecycle (jobs, observers)
  /** Tells both parties the conversation is closed. */
  announceClosed(booking: BookingRecord, panditUserIds: (string | null)[]): void {
    const rooms = [bookingRoom(booking.id), userRoom(booking.customerId)];
    for (const id of panditUserIds) if (id) rooms.push(userRoom(id));
    this.gateway.emitToRooms(rooms, SERVER_EVENT.chatClosed, { bookingId: booking.id });
  }

  /** The `chat.close` job: emits `chat.closed` once the window really is over (idempotent). */
  async closeIfDue(bookingId: string): Promise<boolean> {
    const booking = await this.bookings.findById(bookingId);
    if (!booking || chatWindow(booking, this.clock()).open) return false;
    this.announceClosed(booking, [await this.panditUser(booking)]);
    return true;
  }

  private async panditUser(b: BookingRecord): Promise<string | null> {
    return b.panditId ? this.pandits.userIdOf(b.panditId) : null;
  }

  /** Purges the booking's message bodies when they are due (24 h after completion / cancellation, at once when un-assigned). */
  async purgeIfDue(bookingId: string): Promise<number> {
    const booking = await this.bookings.findById(bookingId);
    if (!booking) return 0;
    const now = this.clock();
    const due = purgeDueAt(booking, now);
    if (due === null || now.getTime() < due.getTime()) return 0;
    return this.repo.purgeBooking(bookingId, now);
  }

  /** Safety net for a missed timer: purges every booking whose bodies are due. */
  async sweepPurge(limit = 200): Promise<number> {
    let purged = 0;
    for (const id of await this.repo.liveBookingIds(limit)) purged += await this.purgeIfDue(id);
    return purged;
  }
}
