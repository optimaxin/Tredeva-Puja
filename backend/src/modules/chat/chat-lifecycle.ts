import { Inject, Injectable } from '@nestjs/common';
import { JOB_QUEUE, type JobQueue } from '../../queue/job-queue.js';
import type { TransitionNotice } from '../bookings/transition-observers.js';
import { PANDIT_DIRECTORY, type PanditDirectory } from '../realtime/pandit-directory.js';
import { ChatService } from './chat.service.js';
import { CHAT_CLOSE_AFTER_MS, CHAT_PURGE_AFTER_MS } from './chat-window.js';

export const CHAT_CLOSE_JOB = 'chat.close';
export const CHAT_PURGE_JOB = 'chat.purge';
export const CHAT_SWEEP_JOB = 'chat.purge-sweep';

const LIVE = ['pandit_assigned', 'pandit_en_route', 'pandit_arrived', 'in_progress'];

/**
 * Chat timers as DELAYED JOBS (never setTimeout): at completion, `chat.close` (+2 h, emits `chat.closed`) and
 * `chat.purge` (+24 h, nulls the bodies); an un-assigned pandit's conversation is purged at once; a cancelled live
 * booking is purged after 24 h. The handlers re-read the booking, so an early or duplicate run is harmless, and the
 * 30-minute sweep catches a timer lost to a crash between commit and enqueue.
 */
@Injectable()
export class ChatLifecycle {
  constructor(
    private readonly chat: ChatService,
    @Inject(JOB_QUEUE) private readonly queue: JobQueue,
    @Inject(PANDIT_DIRECTORY) private readonly pandits: PanditDirectory,
  ) {}

  async onTransition(n: TransitionNotice): Promise<void> {
    if (n.event === 'complete') return this.scheduleCompletion(n);
    const was = n.before.panditId ? await this.pandits.userIdOf(n.before.panditId) : null;
    if (n.event === 'unassign_pandit') {
      this.chat.announceClosed(n.after, [was]);
      await this.chat.purgeIfDue(n.bookingId);
    } else if (n.event === 'cancel' && LIVE.includes(n.from)) {
      this.chat.announceClosed(n.after, [was]);
      await this.queue.add(CHAT_PURGE_JOB, { bookingId: n.bookingId }, this.job('chat-purge', n.bookingId, CHAT_PURGE_AFTER_MS));
    }
  }

  private job(prefix: string, bookingId: string, delayMs: number) {
    return { jobId: `${prefix}:${bookingId}`, delayMs };
  }

  private async scheduleCompletion(n: TransitionNotice): Promise<void> {
    const done = (n.after.completedAt ?? n.at).getTime();
    const delay = (after: number) => Math.max(0, done + after - n.at.getTime());
    await this.queue.add(CHAT_CLOSE_JOB, { bookingId: n.bookingId }, this.job('chat-close', n.bookingId, delay(CHAT_CLOSE_AFTER_MS)));
    await this.queue.add(CHAT_PURGE_JOB, { bookingId: n.bookingId }, this.job('chat-purge', n.bookingId, delay(CHAT_PURGE_AFTER_MS)));
  }
}
