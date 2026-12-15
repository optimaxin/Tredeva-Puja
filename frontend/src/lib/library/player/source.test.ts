import { describe, expect, it } from "vitest";
import type { PlaybackAnswer } from "@/lib/library/types";
import { isTrustedStreamUrl, playbackSource } from "./source";

const base: PlaybackAnswer = {
  hlsUrl: "https://cdn.example.com/p/id/123.sig/master.m3u8",
  expiresAt: "2026-01-01T10:00:00Z",
  access: "premium",
  startPositionMs: 0,
  provider: "r2",
  stream: null,
};
const stream: PlaybackAnswer = {
  ...base,
  hlsUrl:
    "https://customer-abcdefgh12345678.cloudflarestream.com/a.b.c/manifest/video.m3u8",
  provider: "cloudflare-stream",
  stream: { token: "a.b.c" },
};

describe("playbackSource", () => {
  it("plays a premium R2 answer with its expiry and a free one without", () => {
    expect(playbackSource(base)).toEqual({
      url: base.hlsUrl,
      provider: "r2",
      expiresAt: base.expiresAt,
    });
    expect(
      playbackSource({ ...base, access: "free", expiresAt: "2099-01-01T00:00:00Z" })
        .expiresAt,
    ).toBeNull();
  });
  it("treats an answer from an older API (no provider fields) as R2", () => {
    const old = { ...base, provider: undefined, stream: undefined };
    expect(playbackSource(old).provider).toBe("r2");
  });
  it("switches to the Stream URL and expiry when the API returns a stream token", () => {
    expect(playbackSource(stream)).toEqual({
      url: stream.hlsUrl,
      provider: "cloudflare-stream",
      expiresAt: stream.expiresAt,
    });
  });
  it("refuses a Stream answer without a token or on any other host", () => {
    expect(() => playbackSource({ ...stream, stream: null })).toThrow();
    expect(() =>
      playbackSource({
        ...stream,
        hlsUrl: "https://evil.example.com/a.b.c/manifest/video.m3u8",
      }),
    ).toThrow();
    expect(() =>
      playbackSource({
        ...stream,
        hlsUrl: "http://customer-x.cloudflarestream.com/t/manifest/video.m3u8",
      }),
    ).toThrow();
  });
  it("only trusts https cloudflarestream.com hosts", () => {
    expect(isTrustedStreamUrl("https://customer-x.cloudflarestream.com/t/m.m3u8")).toBe(
      true,
    );
    expect(isTrustedStreamUrl("https://cloudflarestream.com.evil.com/t")).toBe(false);
    expect(isTrustedStreamUrl("https://evilcloudflarestream.com/t")).toBe(false);
    expect(isTrustedStreamUrl("not a url")).toBe(false);
  });
});
