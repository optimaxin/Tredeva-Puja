import { describe, expect, it, vi } from "vitest";
import { createQualityMonitor, isPoor } from "./quality";
import { classifyPublishError, isPermissionDenied } from "./errors";
import { countdownParts, formatCountdown, joinWindow, showsLiveCard } from "./window";
import { kbps, localVerdict, measureNetwork, median, recommendedFor } from "./network";
import type { LiveInfo } from "./types";

describe("verdict thresholds (mirror the server)", () => {
  it("good needs 1500 kbps both ways and rtt <= 300", () => {
    expect(localVerdict({ downKbps: 1500, upKbps: 1500, rttMs: 300 })).toBe("good");
    expect(localVerdict({ downKbps: 1499, upKbps: 3000, rttMs: 100 })).toBe("audio_only");
    expect(localVerdict({ downKbps: 3000, upKbps: 3000, rttMs: 301 })).toBe("audio_only");
  });
  it("audio_only from 150 kbps both ways, else poor", () => {
    expect(localVerdict({ downKbps: 150, upKbps: 150, rttMs: 900 })).toBe("audio_only");
    expect(localVerdict({ downKbps: 149, upKbps: 800, rttMs: 50 })).toBe("poor");
    expect(localVerdict({ downKbps: 0, upKbps: 0, rttMs: 9999 })).toBe("poor");
  });
  it("recommends video only for good", () => {
    expect(recommendedFor("good")).toBe("video");
    expect(recommendedFor("audio_only")).toBe("audio");
    expect(recommendedFor("poor")).toBe("audio");
  });
});

describe("measurement maths", () => {
  it("converts bytes and ms to kbps", () => {
    expect(kbps(250_000, 1000)).toBe(2000);
    expect(kbps(0, 10)).toBe(0);
    expect(kbps(100, 0)).toBe(0);
  });
  it("takes the median", () => {
    expect(median([5, 1, 3])).toBe(3);
    expect(median([1, 2, 3, 4])).toBe(2.5);
    expect(median([])).toBe(0);
  });
});

describe("measureNetwork", () => {
  function fakeFetch(opts: { fail?: boolean } = {}) {
    return vi.fn(async (_url: string, init?: RequestInit) => {
      if (opts.fail) throw new TypeError("offline");
      const bytes = Number(new URL(_url, "http://x").searchParams.get("bytes") ?? 0);
      return new Response(init?.method === "POST" ? "{}" : new Uint8Array(bytes || 0), {
        status: 200,
      });
    }) as unknown as typeof fetch;
  }
  it("derives rtt, downlink and uplink from timings", async () => {
    let t = 0;
    const now = () => (t += 100); // every request "takes" 100 ms
    const r = await measureNetwork({ fetch: fakeFetch(), now, url: "/api/live-probe" });
    expect(r.rttMs).toBe(100);
    expect(r.downKbps).toBe(kbps(262_144, 100));
    expect(r.upKbps).toBe(kbps(131_072, 100));
  });
  it("reports a dead network as zeros instead of throwing", async () => {
    const r = await measureNetwork({
      fetch: fakeFetch({ fail: true }),
      now: () => 0,
      url: "/p",
    });
    expect(r).toEqual({ downKbps: 0, upKbps: 0, rttMs: 9999 });
    expect(localVerdict(r)).toBe("poor");
  });
  it("propagates an abort", async () => {
    const ctl = new AbortController();
    ctl.abort();
    const f = vi.fn(async () => {
      throw new DOMException("aborted", "AbortError");
    }) as unknown as typeof fetch;
    await expect(
      measureNetwork({ fetch: f, now: () => 0, url: "/p", signal: ctl.signal }),
    ).rejects.toThrow();
  });
});

describe("joinWindow", () => {
  const NOW = Date.parse("2026-12-01T10:00:00Z");
  const info = (over: Partial<LiveInfo> = {}): LiveInfo => ({
    state: "scheduled",
    opensAt: "2026-12-01T10:30:00Z",
    closesAt: "2026-12-01T13:00:00Z",
    canJoin: false,
    room: "booking-1",
    recording: {
      enabled: true,
      customerConsent: false,
      panditConsent: false,
      state: "none",
    },
    ...over,
  });
  it("counts down before it opens", () => {
    expect(joinWindow(info(), NOW)).toEqual({
      kind: "not-open",
      msUntilOpen: 30 * 60_000,
    });
  });
  it("is open inside the window when the server says canJoin", () => {
    expect(joinWindow(info({ canJoin: true, state: "open" }), NOW + 40 * 60_000)).toEqual(
      { kind: "open" },
    );
  });
  it("is blocked inside the window when canJoin is false", () => {
    expect(joinWindow(info(), NOW + 40 * 60_000)).toEqual({ kind: "blocked" });
  });
  it("is closed after closesAt and for ended or failed sessions", () => {
    expect(
      joinWindow(info({ canJoin: true }), Date.parse("2026-12-01T13:00:00Z")),
    ).toEqual({ kind: "closed" });
    expect(joinWindow(info({ state: "ended" }), NOW)).toEqual({ kind: "closed" });
    expect(joinWindow(info({ state: "failed" }), NOW)).toEqual({ kind: "closed" });
  });
  it("tolerates missing times (the server's canJoin decides)", () => {
    expect(
      joinWindow(info({ opensAt: null, closesAt: null, canJoin: true }), NOW),
    ).toEqual({ kind: "open" });
  });
  it("formats the countdown", () => {
    expect(countdownParts(3_723_000)).toEqual({
      days: 0,
      hours: 1,
      minutes: 2,
      seconds: 3,
    });
    expect(formatCountdown(90_000)).toBe("01:30");
    expect(formatCountdown(3_723_000)).toBe("01:02:03");
    expect(formatCountdown(90_000_000)).toBe("1d 01:00:00");
    expect(formatCountdown(-5)).toBe("00:00");
  });
  it("shows the live card for online bookings only", () => {
    expect(showsLiveCard({ mode: "online", status: "pandit_assigned" })).toBe(true);
    expect(showsLiveCard({ mode: "online", status: "completed" })).toBe(true);
    expect(showsLiveCard({ mode: "online", status: "payment_pending" })).toBe(false);
    expect(showsLiveCard({ mode: "offline", status: "in_progress" })).toBe(false);
  });
});

describe("quality monitor", () => {
  it("falls back once after poor has lasted long enough", () => {
    const m = createQualityMonitor(8000);
    expect(m.update("good", 0)).toBeNull();
    expect(m.update("poor", 1000)).toBeNull();
    expect(m.update("poor", 8999)).toBeNull();
    expect(m.update("lost", 9000)).toBe("fallback");
    expect(m.update("poor", 20_000)).toBeNull();
  });
  it("a recovery resets the clock", () => {
    const m = createQualityMonitor(8000);
    m.update("poor", 0);
    m.update("good", 5000);
    m.update("poor", 6000);
    expect(m.update("poor", 13_000)).toBeNull();
    expect(m.update("poor", 14_000)).toBe("fallback");
  });
  it("unknown does not clear a poor spell", () => {
    const m = createQualityMonitor(1000);
    m.update("poor", 0);
    m.update("unknown", 500);
    expect(m.update("poor", 1000)).toBe("fallback");
    expect(isPoor("lost")).toBe(true);
    expect(isPoor("good")).toBe(false);
  });
});

describe("publish error classification", () => {
  const denied = (message: string) =>
    Object.assign(new Error(message), { name: "NotAllowedError" });
  it("recognises permission refusals", () => {
    expect(isPermissionDenied(denied("x"))).toBe(true);
    expect(isPermissionDenied(new Error("x"))).toBe(false);
  });
  it("names the device when the message does", () => {
    expect(
      classifyPublishError(denied("Permission denied (video)"), { camera: true }),
    ).toBe("camera-denied");
    expect(classifyPublishError(denied("microphone blocked"), { camera: true })).toBe(
      "mic-denied",
    );
    expect(classifyPublishError(denied("denied"), { camera: true })).toBe(
      "devices-denied",
    );
    expect(classifyPublishError(denied("denied"), { camera: false })).toBe("mic-denied");
  });
  it("separates a missing device from other failures", () => {
    expect(
      classifyPublishError(Object.assign(new Error("x"), { name: "NotFoundError" }), {
        camera: true,
      }),
    ).toBe("no-device");
    expect(classifyPublishError(new Error("boom"), { camera: true })).toBe("other");
  });
});
