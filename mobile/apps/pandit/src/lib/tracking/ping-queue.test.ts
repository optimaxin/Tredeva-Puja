import { describe, expect, it } from "vitest";
import { acknowledge, clearBooking, emptyQueue, enqueue, nextBatch, pruneExpired, QUEUE_LIMITS, type QueuedPing } from "./ping-queue";

const B1 = "11111111-1111-4111-8111-111111111111";
const B2 = "22222222-2222-4222-8222-222222222222";
const NOW = 1_800_000_000_000;
const ping = (ts: number, over: Partial<QueuedPing> = {}): QueuedPing => ({ bookingId: B1, lat: 28.6, lng: 77.2, ts, ...over });

describe("ping queue", () => {
  it("dedupes by booking and ts, and sorts by ts", () => {
    const q = enqueue(emptyQueue, [ping(NOW - 1000), ping(NOW - 3000), ping(NOW - 1000)], NOW);
    expect(q.items.map((p) => p.ts)).toEqual([NOW - 3000, NOW - 1000]);
    expect(enqueue(q, [ping(NOW - 1000)], NOW)).toBe(q);
  });
  it("same ts on another booking is not a duplicate", () => {
    expect(enqueue(emptyQueue, [ping(NOW - 1), ping(NOW - 1, { bookingId: B2 })], NOW).items).toHaveLength(2);
  });
  it("rejects invalid coordinates, ids and future clocks", () => {
    const bad = [
      ping(NOW, { lat: 91 }),
      ping(NOW, { lng: -181 }),
      ping(NOW, { lat: NaN }),
      ping(NOW, { bookingId: "nope" }),
      ping(NOW + QUEUE_LIMITS.maxFutureMs + 1),
      ping(0),
      ping(NOW - 1.5),
    ];
    expect(enqueue(emptyQueue, bad, NOW).items).toHaveLength(0);
  });
  it("drops an over-cap accuracy but keeps the position", () => {
    const q = enqueue(emptyQueue, [ping(NOW - 5, { accuracy: 900 }), ping(NOW - 4, { accuracy: 12 })], NOW);
    expect(q.items[0]!.accuracy).toBeUndefined();
    expect(q.items[1]!.accuracy).toBe(12);
  });
  it("overflow drops the oldest and counts them", () => {
    const many = Array.from({ length: QUEUE_LIMITS.maxItems + 10 }, (_, i) => ping(NOW - 1_000_000 + i));
    const q = enqueue(emptyQueue, many, NOW);
    expect(q.items).toHaveLength(QUEUE_LIMITS.maxItems);
    expect(q.dropped).toBe(10);
    expect(q.items[0]!.ts).toBe(NOW - 1_000_000 + 10);
  });
  it("prunes by age", () => {
    const p = pruneExpired({ items: [ping(NOW - QUEUE_LIMITS.maxAgeMs - 10), ping(NOW - 10)], dropped: 0 }, NOW);
    expect(p.items).toHaveLength(1);
    expect(p.dropped).toBe(1);
  });
  it("batches newest first, one booking per batch, capped", () => {
    const items = [
      ...Array.from({ length: 60 }, (_, i) => ping(NOW - 100_000 + i * 10)),
      ping(NOW - 50, { bookingId: B2 }),
    ];
    let q = enqueue(emptyQueue, items, NOW);
    const first = nextBatch(q)!;
    expect(first.bookingId).toBe(B2);
    expect(first.pings).toHaveLength(1);
    q = acknowledge(q, first);
    const second = nextBatch(q)!;
    expect(second.bookingId).toBe(B1);
    expect(second.pings).toHaveLength(50);
    expect(second.pings[49]!.ts).toBe(NOW - 100_000 + 59 * 10); // freshest in the batch
    expect(second.pings[0]!.ts).toBeLessThan(second.pings[49]!.ts);
    q = acknowledge(q, second);
    expect(nextBatch(q)!.pings).toHaveLength(10);
  });
  it("acknowledge as dropped counts, clearBooking removes", () => {
    const q = enqueue(emptyQueue, [ping(NOW - 2), ping(NOW - 1, { bookingId: B2 })], NOW);
    expect(acknowledge(q, nextBatch(q)!, true).dropped).toBe(1);
    expect(clearBooking(q, B1).items.map((p) => p.bookingId)).toEqual([B2]);
    expect(nextBatch(emptyQueue)).toBeNull();
  });
});
