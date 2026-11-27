import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { MetricsService } from '../../../metrics/metrics.service.js';
import { JOB_QUEUE, type JobOptions, type JobQueue } from '../../../queue/job-queue.js';
import { webhookEventNotFound, webhookPayloadInvalid, webhookSignatureInvalid } from '../errors.js';
import {
  BOOKINGS_REPOSITORY,
  type BookingsRepository,
} from '../repositories/bookings.repository.js';
import type { WebhookEventRecord } from '../repositories/records.js';
import { PAYMENT_PROVIDER, type PaymentProvider } from './payment-provider.js';
import { parseWebhookBody } from './webhook-payload.js';

export const PROCESS_WEBHOOK_JOB = 'payment.process-webhook';

/** 8 tries, exponential: 15 s, 30 s, ... 32 min between the last ones (about an hour in total). */
export const WEBHOOK_JOB_OPTIONS: Omit<JobOptions, 'jobId'> = {
  attempts: 8,
  backoff: { type: 'exponential', delayMs: 15_000 },
};

export interface WebhookReceipt {
  status: 'accepted' | 'duplicate';
  eventId: string;
}

const EVENT_ID = /^[A-Za-z0-9_.-]{1,100}$/;

/**
 * The fast half of `POST /webhooks/razorpay`: verify the HMAC of the RAW body, de-duplicate on the event id, store a
 * minimised copy, enqueue processing and return. Nothing else happens in the request. A bad signature stores
 * nothing. Also used by the admin replay.
 */
@Injectable()
export class PaymentWebhookService {
  private readonly logger = new Logger('PaymentWebhook');

  constructor(
    @Inject(BOOKINGS_REPOSITORY) private readonly repo: BookingsRepository,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
    @Inject(JOB_QUEUE) private readonly queue: JobQueue,
    private readonly metrics: MetricsService,
  ) {}

  async receive(
    rawBody: unknown,
    headers: { signature?: string; eventId?: string },
  ): Promise<WebhookReceipt> {
    if (!Buffer.isBuffer(rawBody) || rawBody.length === 0) {
      this.metrics.webhookInvalid.inc({ reason: 'body' });
      throw webhookPayloadInvalid();
    }
    // Verified BEFORE parsing or storing anything.
    if (!headers.signature || !this.provider.verifyWebhook(rawBody, headers.signature)) {
      this.metrics.webhookInvalid.inc({ reason: 'signature' });
      throw webhookSignatureInvalid();
    }
    const parsed = parseWebhookBody(rawBody);
    if (!parsed) {
      this.metrics.webhookInvalid.inc({ reason: 'body' });
      throw webhookPayloadInvalid();
    }
    this.metrics.webhookReceived.inc();
    // Razorpay always sends the id; without one, the body hash still de-duplicates an identical redelivery.
    const eventId =
      headers.eventId && EVENT_ID.test(headers.eventId)
        ? headers.eventId
        : `sha256-${createHash('sha256').update(rawBody).digest('hex')}`;

    const { inserted, event } = await this.repo.insertWebhookEvent({
      eventId,
      provider: this.provider.name,
      eventType: parsed.event,
      payload: { ...parsed },
    });
    if (!inserted) this.metrics.webhookDuplicate.inc();
    // A duplicate of an event that is still unprocessed is re-enqueued: if the first delivery stored the row but
    // failed to enqueue (Redis down, 500 to Razorpay), this retry is what recovers it. The job id de-duplicates.
    if (inserted || (!event.processedAt && !event.deadLetteredAt)) await this.enqueue(eventId);
    return { status: inserted ? 'accepted' : 'duplicate', eventId };
  }

  private enqueue(eventId: string): Promise<void> {
    return this.queue.add(
      PROCESS_WEBHOOK_JOB,
      { eventId },
      { ...WEBHOOK_JOB_OPTIONS, jobId: `pwh-${eventId}` },
    );
  }

  /** Admin: runs a stored (failed, dead or even processed) event again. Processing is idempotent. */
  async replay(eventId: string): Promise<WebhookEventRecord> {
    const before = await this.repo.findWebhookEvent(eventId);
    if (!before) throw webhookEventNotFound();
    const reset = await this.repo.resetWebhookEvent(eventId);
    if (!reset) throw webhookEventNotFound();
    this.logger.log(`replaying webhook event ${eventId} (was ${before.eventType})`);
    // Distinct job id: the dead job of the same event may still sit in the queue's failed set.
    await this.queue.add(
      PROCESS_WEBHOOK_JOB,
      { eventId },
      { ...WEBHOOK_JOB_OPTIONS, jobId: `pwh-${eventId}-r${Date.now()}` },
    );
    return reset;
  }
}
