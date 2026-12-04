import { describe, expect, it } from "vitest";
import { backoffDelay, canAttempt, initialBackoff, onFailure, onSuccess } from "./backoff";

describe("backoff", () => {
  it("doubles per attempt and caps", () => {
    const zero = () => 0;
    expect(backoffDelay(1, { rand: zero })).toBe(2500);
    expect(backoffDelay(2, { rand: zero })).toBe(5000);
    expect(backoffDelay(3, { rand: zero })).toBe(10000);
    expect(backoffDelay(30, { rand: zero })).toBe(150000);
  });
  it("jitter stays within [exp/2, exp]", () => {
    expect(backoffDelay(1, { rand: () => 0.999 })).toBeLessThanOrEqual(5000);
    expect(backoffDelay(1, { rand: () => 0.999 })).toBeGreaterThan(4900);
  });
  it("tracks attempts and resets on success", () => {
    const s = onFailure(onFailure(initialBackoff, 1000, { rand: () => 0 }), 2000, { rand: () => 0 });
    expect(s.attempts).toBe(2);
    expect(s.nextAt).toBe(2000 + 5000);
    expect(canAttempt(s, 3000)).toBe(false);
    expect(canAttempt(s, 7000)).toBe(true);
    expect(onSuccess()).toEqual(initialBackoff);
  });
});
