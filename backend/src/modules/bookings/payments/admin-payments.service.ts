import { Inject, Injectable } from '@nestjs/common';
import { buildPage, parsePageQuery, type Page } from '../../../common/pagination/cursor.js';
import { BOOKINGS_DEFAULT_LIMIT } from '../constants.js';
import type { WebhookListQueryInput } from '../dto/schemas.js';
import {
  BOOKINGS_REPOSITORY,
  type BookingsRepository,
} from '../repositories/bookings.repository.js';
import type { WebhookEventRecord } from '../repositories/records.js';
import { PaymentWebhookService } from './payment-webhook.service.js';

export interface WebhookEventView {
  eventId: string;
  eventType: string;
  status: 'pending' | 'failed' | 'dead' | 'processed';
  receivedAt: string;
  processedAt: string | null;
  attempts: number;
  lastError: string | null;
  deadLetteredAt: string | null;
}

const statusOf = (e: WebhookEventRecord): WebhookEventView['status'] =>
  e.deadLetteredAt ? 'dead' : e.processedAt ? 'processed' : e.attempts > 0 ? 'failed' : 'pending';

/** The payload is deliberately NOT returned: the list is for triage, and the stored copy is already minimised. */
export const toWebhookView = (e: WebhookEventRecord): WebhookEventView => ({
  eventId: e.eventId,
  eventType: e.eventType,
  status: statusOf(e),
  receivedAt: e.receivedAt.toISOString(),
  processedAt: e.processedAt?.toISOString() ?? null,
  attempts: e.attempts,
  lastError: e.lastError,
  deadLetteredAt: e.deadLetteredAt?.toISOString() ?? null,
});

@Injectable()
export class AdminPaymentsService {
  constructor(
    @Inject(BOOKINGS_REPOSITORY) private readonly repo: BookingsRepository,
    private readonly webhooks: PaymentWebhookService,
  ) {}

  async list(q: WebhookListQueryInput): Promise<Page<WebhookEventView>> {
    const page = parsePageQuery<{ ts: string; id: string }>(q, {
      defaultLimit: BOOKINGS_DEFAULT_LIMIT,
      maxLimit: 100,
      validate: (v): v is { ts: string; id: string } =>
        typeof v.ts === 'string' && typeof v.id === 'string',
    });
    const rows = await this.repo.listWebhookEvents({
      status: q.status,
      after: page.after,
      limit: page.fetchLimit,
    });
    const built = buildPage(rows, page.limit, (r) => ({ ts: r.cursorTs, id: r.record.eventId }));
    return { items: built.items.map((r) => toWebhookView(r.record)), nextCursor: built.nextCursor };
  }

  async replay(eventId: string): Promise<{ before: WebhookEventView; after: WebhookEventView }> {
    const before = await this.repo.findWebhookEvent(eventId);
    const after = await this.webhooks.replay(eventId);
    return { before: toWebhookView(before!), after: toWebhookView(after) };
  }
}
