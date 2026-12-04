import { describe, expect, it } from "vitest";
import { memoryStore } from "../kv";
import { flushQueue } from "./flush";
import { createTrackingStore } from "./store";

const B = "11111111-1111-4111-8111-111111111111";
const NOW = 1_800_000_000_000;
const p = (ts: number) => ({ bookingId: B, lat: 1, lng: 2, ts });

describe("tracking store", () => {
  it("persists and survives a corrupt value", async () => {
    const kv = memoryStore();
    const s = createTrackingStore(kv);
    await s.append([p(NOW - 3), p(NOW - 2)], NOW);
    expect(await s.count()).toBe(2);
    await kv.setItem("pandit.pingQueue.v1", "{not json");
    expect(await s.count()).toBe(0);
    await kv.setItem("pandit.pingQueue.v1", JSON.stringify({ queue: "x" }));
    expect(await s.count()).toBe(0);
  });
  it("concurrent appends are not lost", async () => {
    const s = createTrackingStore(memoryStore());
    await Promise.all(Array.from({ length: 20 }, (_, i) => s.append([p(NOW - 100 + i)], NOW)));
    expect(await s.count()).toBe(20);
  });
  it("a flush does not erase pings appended while its request was in flight", async () => {
    const s = createTrackingStore(memoryStore());
    await s.append([p(NOW - 10), p(NOW - 9)], NOW);
    const r = await flushQueue({
      ...s.flushIO(),
      now: () => NOW,
      post: async () => {
        await s.append([p(NOW - 1)], NOW); // background task fires mid-request
      },
    });
    expect(r.sent).toBe(2);
    const left = (await s.readPings()).queue.items;
    expect(left.map((x) => x.ts)).toEqual([NOW - 1]);
  });
  it("active tracking round trip", async () => {
    const s = createTrackingStore(memoryStore());
    expect(await s.readActive()).toBeNull();
    await s.setActive({ bookingId: B, status: "pandit_en_route", lastFix: null });
    await s.updateActive((a) => (a ? { ...a, lastFix: { lat: 1, lng: 2, ts: 5 } } : a));
    expect((await s.readActive())?.lastFix?.ts).toBe(5);
    await s.setActive(null);
    expect(await s.readActive()).toBeNull();
  });
  it("clearBooking removes a finished job's pings", async () => {
    const s = createTrackingStore(memoryStore());
    await s.append([p(NOW - 3)], NOW);
    await s.clearBooking(B);
    expect(await s.count()).toBe(0);
  });
});
