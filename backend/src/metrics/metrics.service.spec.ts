import { describe, expect, it } from 'vitest';
import { MetricsService } from './metrics.service.js';

describe('MetricsService (phase 10 series)', () => {
  it('exposes the sockets gauge', async () => {
    const m = new MetricsService();
    m.socketsConnected.inc();
    m.socketsConnected.inc();
    m.socketsConnected.dec();
    expect(await m.render()).toMatch(/realtime_sockets_connected\{[^}]*\} 1\b/);
  });

  it('samples queue depth on scrape and drops stale states', async () => {
    const m = new MetricsService();
    expect(await m.render()).not.toMatch(/queue_depth\{/);
    let counts: Record<string, number> = { waiting: 4, delayed: 9 };
    m.setQueueDepthSource(() => Promise.resolve(counts));
    let out = await m.render();
    expect(out).toMatch(/queue_depth\{[^}]*state="waiting"[^}]*\} 4/);
    expect(out).toMatch(/queue_depth\{[^}]*state="delayed"[^}]*\} 9/);
    counts = { waiting: 0 };
    out = await m.render();
    expect(out).not.toMatch(/state="delayed"/);
  });

  it('a failing depth source does not fail the scrape', async () => {
    const m = new MetricsService();
    m.setQueueDepthSource(() => Promise.reject(new Error('redis down')));
    await expect(m.render()).resolves.toContain('http_request_duration_seconds');
  });

  it('counts payment attempts by outcome', async () => {
    const m = new MetricsService();
    m.paymentAttempts.inc({ outcome: 'captured' });
    m.paymentAttempts.inc({ outcome: 'captured' });
    m.paymentAttempts.inc({ outcome: 'failed' });
    const out = await m.render();
    expect(out).toMatch(/payment_attempts_total\{[^}]*outcome="captured"[^}]*\} 2/);
    expect(out).toMatch(/payment_attempts_total\{[^}]*outcome="failed"[^}]*\} 1/);
  });
});
