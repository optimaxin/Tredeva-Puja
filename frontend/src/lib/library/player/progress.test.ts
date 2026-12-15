import { describe, expect, it } from "vitest";
import { createProgressSaver } from "./progress";

const D = 600_000;

describe("progress saver", () => {
  it("saves the first tick, then at most every 10 s", () => {
    const s = createProgressSaver();
    expect(
      s.offer({ nowMs: 0, positionMs: 1000, durationMs: D, reason: "tick" }),
    ).toEqual({
      positionMs: 1000,
      durationMs: D,
      completed: false,
    });
    expect(
      s.offer({ nowMs: 4000, positionMs: 5000, durationMs: D, reason: "tick" }),
    ).toBeNull();
    expect(
      s.offer({ nowMs: 9999, positionMs: 10_000, durationMs: D, reason: "tick" }),
    ).toBeNull();
    expect(
      s.offer({ nowMs: 10_000, positionMs: 11_000, durationMs: D, reason: "tick" })
        ?.positionMs,
    ).toBe(11_000);
  });

  it("saves at once on pause and unload, ignoring the interval", () => {
    const s = createProgressSaver();
    s.offer({ nowMs: 0, positionMs: 1000, durationMs: D, reason: "tick" });
    expect(
      s.offer({ nowMs: 500, positionMs: 20_000, durationMs: D, reason: "pause" })
        ?.positionMs,
    ).toBe(20_000);
    expect(
      s.offer({ nowMs: 600, positionMs: 30_000, durationMs: D, reason: "unload" })
        ?.positionMs,
    ).toBe(30_000);
  });

  it("does not resend an unchanged position", () => {
    const s = createProgressSaver();
    s.offer({ nowMs: 0, positionMs: 20_000, durationMs: D, reason: "tick" });
    expect(
      s.offer({ nowMs: 20_000, positionMs: 20_200, durationMs: D, reason: "pause" }),
    ).toBeNull();
  });

  it("marks completed at 95 % and sends the crossing immediately; stays completed", () => {
    const s = createProgressSaver();
    s.offer({ nowMs: 0, positionMs: 100_000, durationMs: D, reason: "tick" });
    const crossing = s.offer({
      nowMs: 1000,
      positionMs: 570_000,
      durationMs: D,
      reason: "tick",
    });
    expect(crossing?.completed).toBe(true);
    // Seeking back does not un-complete.
    const back = s.offer({
      nowMs: 30_000,
      positionMs: 10_000,
      durationMs: D,
      reason: "pause",
    });
    expect(back?.completed).toBe(true);
  });

  it("ignores bad input and clamps the position to the duration", () => {
    const s = createProgressSaver();
    expect(
      s.offer({ nowMs: 0, positionMs: NaN, durationMs: D, reason: "tick" }),
    ).toBeNull();
    expect(
      s.offer({ nowMs: 0, positionMs: 5, durationMs: 0, reason: "tick" }),
    ).toBeNull();
    expect(
      s.offer({ nowMs: 0, positionMs: D + 5000, durationMs: D, reason: "ended" })
        ?.positionMs,
    ).toBe(D);
  });
});
