import { describe, expect, it } from "vitest";
import { createIdempotencyKeys, stableStringify } from "./idempotency";

function counter() {
  let n = 0;
  return () => `key-${++n}`;
}

describe("stableStringify", () => {
  it("ignores key order and undefined values", () => {
    expect(stableStringify({ b: 1, a: { d: 2, c: undefined, e: [1, 2] } })).toBe(
      stableStringify({ a: { e: [1, 2], d: 2 }, b: 1 }),
    );
  });

  it("tells different bodies apart", () => {
    expect(stableStringify({ a: 1 })).not.toBe(stableStringify({ a: 2 }));
  });
});

describe("createIdempotencyKeys", () => {
  it("returns the same key for retries of the same body (double click, flaky network)", () => {
    const keys = createIdempotencyKeys(counter());
    const body = {
      pujaTypeId: "p1",
      mode: "online",
      scheduledFor: "2026-12-01T01:00:00Z",
    };
    const first = keys.keyFor("create", body);
    expect(keys.keyFor("create", { ...body })).toBe(first);
    expect(
      keys.keyFor("create", {
        scheduledFor: body.scheduledFor,
        mode: "online",
        pujaTypeId: "p1",
      }),
    ).toBe(first);
  });

  it("issues a new key when the body changes", () => {
    const keys = createIdempotencyKeys(counter());
    const a = keys.keyFor("create", { slot: "9am" });
    const b = keys.keyFor("create", { slot: "10am" });
    expect(b).not.toBe(a);
    expect(keys.keyFor("create", { slot: "10am" })).toBe(b);
  });

  it("keeps scopes independent", () => {
    const keys = createIdempotencyKeys(counter());
    const create = keys.keyFor("create", { x: 1 });
    const pay = keys.keyFor("pay", "booking-1");
    expect(pay).not.toBe(create);
    expect(keys.keyFor("create", { x: 1 })).toBe(create);
  });

  it("rotate forces a new attempt for one scope only", () => {
    const keys = createIdempotencyKeys(counter());
    const create = keys.keyFor("create", { x: 1 });
    const pay = keys.keyFor("pay", "b1");
    keys.rotate("pay");
    expect(keys.keyFor("pay", "b1")).not.toBe(pay);
    expect(keys.keyFor("create", { x: 1 })).toBe(create);
  });

  it("reset forgets everything", () => {
    const keys = createIdempotencyKeys(counter());
    const a = keys.keyFor("create", { x: 1 });
    keys.reset();
    expect(keys.keyFor("create", { x: 1 })).not.toBe(a);
  });

  it("generates unique default keys", () => {
    const keys = createIdempotencyKeys();
    const a = keys.keyFor("a", 1);
    const b = keys.keyFor("b", 1);
    expect(a).not.toBe(b);
    expect(a.length).toBeGreaterThan(8);
  });
});
