import { describe, expect, it } from "vitest";
import {
  embeddableStreamUrl,
  liveKitEmbedHost,
  safeRecordingUrl,
  streamPhase,
} from "./stream";
import type { TempleBookingView } from "./types";

describe("embeddableStreamUrl", () => {
  it("accepts a YouTube embed URL", () => {
    expect(embeddableStreamUrl("https://www.youtube.com/embed/abcDEF12345")).toBe(
      "https://www.youtube.com/embed/abcDEF12345",
    );
    expect(
      embeddableStreamUrl("https://www.youtube-nocookie.com/embed/abcDEF12345"),
    ).not.toBeNull();
  });

  it("refuses anything that is not an https YouTube embed or the configured LiveKit host", () => {
    for (const bad of [
      null,
      "",
      "not a url",
      "http://www.youtube.com/embed/abcDEF12345",
      "https://www.youtube.com/watch?v=abcDEF12345",
      "https://www.youtube.com/embed/abc/../../evil",
      "https://www.youtube.com/embed/",
      "https://youtube.com.evil.example/embed/abcDEF12345",
      "https://evil.example/embed/abcDEF12345",
      "https://user:pw@www.youtube.com/embed/abcDEF12345",
      "https://www.youtube.com:8443/embed/abcDEF12345",
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "//www.youtube.com/embed/abcDEF12345",
    ]) {
      expect(embeddableStreamUrl(bad, null), String(bad)).toBeNull();
    }
  });

  it("accepts the configured LiveKit host only, and only over https", () => {
    expect(
      embeddableStreamUrl("https://live.example.org/room/x", "live.example.org"),
    ).toBe("https://live.example.org/room/x");
    expect(embeddableStreamUrl("https://live.example.org/room/x", null)).toBeNull();
    expect(
      embeddableStreamUrl("https://other.example.org/room/x", "live.example.org"),
    ).toBeNull();
    expect(
      embeddableStreamUrl("http://live.example.org/room/x", "live.example.org"),
    ).toBeNull();
    expect(liveKitEmbedHost("  Live.Example.org ")).toBe("live.example.org");
    expect(liveKitEmbedHost("bad host/")).toBeNull();
    expect(liveKitEmbedHost(undefined)).toBeNull();
  });
});

describe("safeRecordingUrl", () => {
  it("keeps plain https links only", () => {
    expect(safeRecordingUrl("https://example.org/r.mp4")).toBe(
      "https://example.org/r.mp4",
    );
    expect(safeRecordingUrl("http://example.org/r.mp4")).toBeNull();
    expect(safeRecordingUrl("javascript:alert(1)")).toBeNull();
    expect(safeRecordingUrl("https://a:b@example.org/")).toBeNull();
    expect(safeRecordingUrl(null)).toBeNull();
  });
});

describe("streamPhase", () => {
  const booking = (over: Partial<TempleBookingView> = {}) => ({
    viewingMode: "live" as const,
    status: "confirmed" as const,
    slot: {
      id: "s",
      startsAt: "2026-12-01T06:00:00.000Z",
      endsAt: "2026-12-01T07:00:00.000Z",
    },
    ...over,
  });
  it("waits until 30 minutes before the start, is open until 3 hours after the end, then ends", () => {
    expect(streamPhase(booking(), new Date("2026-12-01T05:29:59.000Z"))).toBe("waiting");
    expect(streamPhase(booking(), new Date("2026-12-01T05:30:00.000Z"))).toBe("open");
    expect(streamPhase(booking(), new Date("2026-12-01T10:00:00.000Z"))).toBe("open");
    expect(streamPhase(booking(), new Date("2026-12-01T10:00:01.000Z"))).toBe("ended");
  });
  it("has no stream for in-person, recording or unpaid bookings", () => {
    const now = new Date("2026-12-01T06:10:00.000Z");
    expect(streamPhase(booking({ viewingMode: "in_person" }), now)).toBe("not-live");
    expect(streamPhase(booking({ viewingMode: "recording" }), now)).toBe("not-live");
    expect(streamPhase(booking({ status: "held" }), now)).toBe("not-live");
    expect(streamPhase(booking({ status: "refunded" }), now)).toBe("not-live");
  });
});
