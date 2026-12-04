import { describe, expect, it } from "vitest";
import { initialBackoff, type BackoffState } from "../backoff";
import { classifyFailure, flushQueue } from "./flush";
import { emptyQueue, enqueue, QUEUE_LIMITS, type Batch, type QueuedPing, type QueueState } from "./ping-queue";

const B = "11111111-1111-4111-8111-111111111111";
const NOW = 1_800_000_000_000;
const mk = (n: number): QueuedPing[] => Array.from({ length: n }, (_, i) => ({ bookingId: B, lat: 1, lng: 2, ts: NOW - 100_000 + i }));
const err = (status: number) => Object.assign(new Error("x"), { status });

function harness(count: number, post: (b: Batch) => Promise<void>, backoff: BackoffState = initialBackoff) {
  let doc = { queue: enqueue(emptyQueue, mk(count), NOW) as QueueState, backoff };
  return {
    get doc() {
      return doc;
    },
    run: (extra: { maxBatches?: number } = {}) =>
      flushQueue({ load: async () => doc, save: async (s) => void (doc = s), post, now: () => NOW, backoff: { rand: () => 0 }, ...extra }),
  };
}

describe("classifyFailure", () => {
  it("maps statuses", () => {
    expect(classifyFailure(err(0))).toBe("retry");
    expect(classifyFailure(err(503))).toBe("retry");
    expect(classifyFailure(err(429))).toBe("retry");
    expect(classifyFailure(err(401))).toBe("pause");
    expect(classifyFailure(err(403))).toBe("pause");
    expect(classifyFailure(err(409))).toBe("drop");
    expect(classifyFailure(err(404))).toBe("drop");
    expect(classifyFailure(err(400))).toBe("drop");
    expect(classifyFailure(new Error("boom"))).toBe("retry");
  });
});

describe("flushQueue", () => {
  it("drains in batches and clears backoff", async () => {
    const batches: number[] = [];
    const h = harness(120, async (b) => void batches.push(b.pings.length));
    const r = await h.run();
    expect(batches).toEqual([QUEUE_LIMITS.batchSize, QUEUE_LIMITS.batchSize, 20]);
    expect(r).toMatchObject({ sent: 120, remaining: 0, status: "idle" });
    expect(h.doc.queue.items).toHaveLength(0);
  });
  it("keeps the queue and backs off on a network failure", async () => {
    const h = harness(10, async () => {
      throw err(0);
    });
    const r = await h.run();
    expect(r.status).toBe("retry");
    expect(r.remaining).toBe(10);
    expect(h.doc.backoff.attempts).toBe(1);
    expect(h.doc.backoff.nextAt).toBeGreaterThan(NOW);
  });
  it("does not attempt before nextAt", async () => {
    let calls = 0;
    const h = harness(5, async () => void calls++, { attempts: 3, nextAt: NOW + 10_000 });
    expect((await h.run()).status).toBe("waiting");
    expect(calls).toBe(0);
  });
  it("partial success keeps the unsent remainder", async () => {
    let n = 0;
    const h = harness(120, async () => {
      if (++n === 2) throw err(500);
    });
    const r = await h.run();
    expect(r).toMatchObject({ sent: 50, remaining: 70, status: "retry" });
  });
  it("drops a batch the server refuses for good and continues", async () => {
    let n = 0;
    const h = harness(60, async () => {
      if (++n === 1) throw err(409);
    });
    const r = await h.run();
    expect(r).toMatchObject({ dropped: 50, sent: 10, remaining: 0, status: "idle" });
    expect(h.doc.queue.dropped).toBe(50);
  });
  it("pauses without touching backoff on 401/403", async () => {
    const h = harness(5, async () => {
      throw err(401);
    });
    const r = await h.run();
    expect(r.status).toBe("paused");
    expect(h.doc.backoff.attempts).toBe(0);
    expect(r.remaining).toBe(5);
  });
  it("reports empty and stops early at maxBatches", async () => {
    expect((await harness(0, async () => undefined).run()).status).toBe("empty");
    const r = await harness(200, async () => undefined).run({ maxBatches: 2 });
    expect(r).toMatchObject({ sent: 100, remaining: 100, status: "stopped-early" });
  });
});
