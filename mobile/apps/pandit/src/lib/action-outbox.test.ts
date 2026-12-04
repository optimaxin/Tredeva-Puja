import { describe, expect, it } from "vitest";
import { enqueueAction, emptyOutbox, flushOutbox, hasPending, isQueueable, type OutboxItem, type OutboxState } from "./action-outbox";

const B = "11111111-1111-4111-8111-111111111111";
const err = (status: number) => Object.assign(new Error("x"), { status });

function run(state: OutboxState, post: (i: OutboxItem) => Promise<void>, now = 1000) {
  let doc = state;
  const dropped: string[] = [];
  return flushOutbox({ load: async () => doc, save: async (s) => void (doc = s), post, now: () => now, backoff: { rand: () => 0 }, onDropped: (i) => dropped.push(i.key) }).then((r) => ({ r, doc, dropped }));
}

describe("action outbox", () => {
  it("queues one pending step per booking+action", () => {
    let s = enqueueAction(emptyOutbox, B, "depart", 1);
    s = enqueueAction(s, B, "depart", 2);
    s = enqueueAction(s, B, "arrive", 3);
    expect(s.items.map((i) => i.action)).toEqual(["depart", "arrive"]);
    expect(hasPending(s, B)).toBe(true);
    expect(hasPending(s, "x")).toBe(false);
  });
  it("start is never queued", () => {
    expect([isQueueable("depart"), isQueueable("arrive"), isQueueable("complete"), isQueueable("start")]).toEqual([true, true, true, false]);
  });
  it("sends in order and empties", async () => {
    const sent: string[] = [];
    const s = enqueueAction(enqueueAction(emptyOutbox, B, "depart", 1), B, "arrive", 2);
    const { r, doc } = await run(s, async (i) => void sent.push(i.action));
    expect(sent).toEqual(["depart", "arrive"]);
    expect(r).toMatchObject({ sent: 2, remaining: 0, status: "idle" });
    expect(doc.items).toHaveLength(0);
  });
  it("a transient failure stops the line so order is kept", async () => {
    const sent: string[] = [];
    const s = enqueueAction(enqueueAction(emptyOutbox, B, "depart", 1), B, "arrive", 2);
    const { r, doc } = await run(s, async (i) => {
      sent.push(i.action);
      throw err(0);
    });
    expect(sent).toEqual(["depart"]);
    expect(r.status).toBe("retry");
    expect(doc.items).toHaveLength(2);
    expect(doc.backoff.attempts).toBe(1);
  });
  it("waits out the backoff", async () => {
    const s: OutboxState = { ...enqueueAction(emptyOutbox, B, "depart", 1), backoff: { attempts: 2, nextAt: 5000 } };
    expect((await run(s, async () => undefined, 1000)).r.status).toBe("waiting");
  });
  it("drops a step the server refuses (409) and carries on", async () => {
    const s = enqueueAction(enqueueAction(emptyOutbox, B, "depart", 1), B, "arrive", 2);
    const { r, dropped } = await run(s, async (i) => {
      if (i.action === "depart") throw err(409);
    });
    expect(dropped).toEqual([`${B}:depart`]);
    expect(r).toMatchObject({ sent: 1, dropped: 1, remaining: 0 });
  });
  it("pauses on 401 and keeps everything", async () => {
    const s = enqueueAction(emptyOutbox, B, "complete", 1);
    const { r, doc } = await run(s, async () => {
      throw err(401);
    });
    expect(r.status).toBe("paused");
    expect(doc.items).toHaveLength(1);
    expect(doc.backoff.attempts).toBe(0);
  });
});
