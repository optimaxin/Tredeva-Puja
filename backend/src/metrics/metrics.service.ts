import { Injectable } from '@nestjs/common';
import { collectDefaultMetrics, Counter, Gauge, Histogram, Registry } from 'prom-client';

@Injectable()
export class MetricsService {
  readonly registry = new Registry();
  readonly httpDuration: Histogram<'method' | 'route' | 'status_code'>;
  /** Payment webhooks: received (signature ok), duplicate, invalid (bad signature/body), processed, failed. */
  readonly webhookReceived: Counter;
  readonly webhookDuplicate: Counter;
  readonly webhookInvalid: Counter<'reason'>;
  readonly webhookProcessed: Counter<'event'>;
  readonly webhookFailed: Counter<'event'>;
  readonly webhookDeadLettered: Counter;
  readonly queueJobFailures: Counter<'job'>;
  readonly outboxLagSeconds: Gauge;
  readonly outboxDue: Gauge;
  readonly refundsProcessed: Counter;
  readonly refundsFailed: Counter;
  readonly reconciliationRuns: Counter<'status'>;
  /** Unresolved drift found by a reconciliation run (alert on any increase). */
  readonly reconciliationMismatches: Counter<'kind'>;
  readonly reconciliationFixed: Counter<'kind'>;
  readonly invoicesGenerated: Counter;
  readonly creditNotesGenerated: Counter;
  readonly emailsSent: Counter<'topic'>;
  /** Phase 10: open Socket.IO connections on this process. */
  readonly socketsConnected: Gauge;
  readonly socketConnectionsTotal: Counter;
  /** Phase 10: job queue depth by BullMQ state (sampled on scrape). */
  readonly queueDepth: Gauge<'state'>;
  /** Phase 10: payment attempts by outcome (created = order made, captured, failed). Success rate = captured / (captured + failed). */
  readonly paymentAttempts: Counter<'outcome'>;
  private queueDepthSource: (() => Promise<Record<string, number>>) | null = null;

  constructor() {
    this.registry.setDefaultLabels({ app: 'tredeva-puja-api' });
    collectDefaultMetrics({ register: this.registry });
    this.httpDuration = new Histogram({
      name: 'http_request_duration_seconds',
      help: 'HTTP request duration in seconds',
      labelNames: ['method', 'route', 'status_code'],
      buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
      registers: [this.registry],
    });
    const counter = <L extends string = never>(name: string, help: string, labelNames: L[] = []) =>
      new Counter<L>({ name, help, labelNames, registers: [this.registry] });
    this.webhookReceived = counter(
      'payment_webhook_received_total',
      'Webhooks with a valid signature',
    );
    this.webhookDuplicate = counter(
      'payment_webhook_duplicate_total',
      'Webhook deliveries ignored as duplicates of a stored event id',
    );
    this.webhookInvalid = counter(
      'payment_webhook_invalid_total',
      'Webhooks rejected before storing (bad signature or body)',
      ['reason'],
    );
    this.webhookProcessed = counter('payment_webhook_processed_total', 'Webhook events processed', [
      'event',
    ]);
    this.webhookFailed = counter(
      'payment_webhook_failed_total',
      'Failed webhook processing attempts',
      ['event'],
    );
    this.webhookDeadLettered = counter(
      'payment_webhook_dead_lettered_total',
      'Webhook events that ran out of retries (an admin can replay them)',
    );
    this.queueJobFailures = counter('queue_job_failures_total', 'Failed job runs by job name', [
      'job',
    ]);
    this.refundsProcessed = counter('refunds_processed_total', 'Refunds confirmed by the gateway');
    this.refundsFailed = counter(
      'refunds_failed_total',
      'Refunds that failed at the gateway or ran out of retries (an admin must act)',
    );
    this.reconciliationRuns = counter(
      'reconciliation_runs_total',
      'Reconciliation runs by final status',
      ['status'],
    );
    this.reconciliationMismatches = counter(
      'reconciliation_mismatches_total',
      'Unresolved payment/refund drift found by reconciliation, by kind',
      ['kind'],
    );
    this.reconciliationFixed = counter(
      'reconciliation_fixed_total',
      'Drift reconciliation repaired itself through the idempotent capture path',
      ['kind'],
    );
    this.invoicesGenerated = counter('invoices_generated_total', 'GST invoices issued');
    this.creditNotesGenerated = counter('credit_notes_generated_total', 'GST credit notes issued');
    this.emailsSent = counter('emails_sent_total', 'Transactional emails handed to the provider', [
      'topic',
    ]);
    this.socketsConnected = new Gauge({
      name: 'realtime_sockets_connected',
      help: 'Open Socket.IO connections on this process',
      registers: [this.registry],
    });
    this.socketConnectionsTotal = counter(
      'realtime_socket_connections_total',
      'Socket.IO connections accepted since process start',
    );
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const self = this;
    this.queueDepth = new Gauge({
      name: 'queue_depth',
      help: 'Jobs in the BullMQ queue by state (waiting, active, delayed, failed)',
      labelNames: ['state'],
      registers: [this.registry],
      async collect() {
        const counts = await self.sampleQueueDepth();
        this.reset();
        for (const [state, n] of Object.entries(counts)) this.set({ state }, n);
      },
    });
    this.paymentAttempts = counter(
      'payment_attempts_total',
      'Payment attempts by outcome (created, captured, failed)',
      ['outcome'],
    );
    this.outboxLagSeconds = new Gauge({
      name: 'outbox_lag_seconds',
      help: 'Age of the oldest due outbox row this process handles (0 when none)',
      registers: [this.registry],
    });
    this.outboxDue = new Gauge({
      name: 'outbox_due_rows',
      help: 'Due, unprocessed outbox rows of the topics this process handles',
      registers: [this.registry],
    });
  }

  /** Registered once by the queue module; absent (dev InlineQueue) means no depth series. */
  setQueueDepthSource(source: (() => Promise<Record<string, number>>) | null): void {
    this.queueDepthSource = source;
  }

  async sampleQueueDepth(): Promise<Record<string, number>> {
    if (!this.queueDepthSource) return {};
    try {
      return await this.queueDepthSource();
    } catch {
      return {}; // a Redis blip must not fail the scrape
    }
  }

  render(): Promise<string> {
    return this.registry.metrics();
  }
}
