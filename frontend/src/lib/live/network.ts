/**
 * Client-side pre-call network test (decision 3). Measures round-trip time with small requests,
 * downlink by timing a download and uplink by timing an upload, against a probe URL. The server
 * turns the numbers into a verdict (thresholds below mirror it only as an offline fallback).
 */
import type { NetworkMeasurement, NetworkVerdict, RecommendedMode } from "./types";

/** The contract's fixed thresholds (decision 3). */
export const GOOD_KBPS = 1500;
export const GOOD_RTT_MS = 300;
export const AUDIO_ONLY_KBPS = 150;

export function localVerdict(m: NetworkMeasurement): NetworkVerdict {
  if (m.downKbps >= GOOD_KBPS && m.upKbps >= GOOD_KBPS && m.rttMs <= GOOD_RTT_MS)
    return "good";
  if (m.downKbps >= AUDIO_ONLY_KBPS && m.upKbps >= AUDIO_ONLY_KBPS) return "audio_only";
  return "poor";
}

export const recommendedFor = (v: NetworkVerdict): RecommendedMode =>
  v === "good" ? "video" : "audio";

/** kilobits per second for `bytes` moved in `ms`. */
export function kbps(bytes: number, elapsedMs: number): number {
  if (!(elapsedMs > 0) || !(bytes > 0)) return 0;
  return Math.round((bytes * 8) / elapsedMs);
}

export function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

export interface ProbeDeps {
  fetch: typeof fetch;
  /** Monotonic ms (performance.now). */
  now: () => number;
  /** Same-origin probe endpoint (`/api/live-probe`). */
  url: string;
  signal?: AbortSignal;
}

export const PROBE_DOWN_BYTES = 262_144;
export const PROBE_UP_BYTES = 131_072;
export const RTT_SAMPLES = 5;

/**
 * Runs the probe. Any failed request counts as 0 for its measure (so a dead network gives a
 * "poor" verdict instead of throwing); an abort propagates.
 */
export async function measureNetwork(deps: ProbeDeps): Promise<NetworkMeasurement> {
  const { fetch: f, now, url, signal } = deps;
  const bust = () => `_=${Math.random().toString(36).slice(2)}`;

  const rtts: number[] = [];
  for (let i = 0; i < RTT_SAMPLES; i++) {
    const t0 = now();
    try {
      const res = await f(`${url}?bytes=1&${bust()}`, { cache: "no-store", signal });
      await res.arrayBuffer();
      if (res.ok) rtts.push(now() - t0);
    } catch (e) {
      if (signal?.aborted) throw e;
    }
  }
  // Best of the lowest samples is closer to the true path RTT than the mean.
  const rttMs = rtts.length ? Math.round(median(rtts)) : 9999;

  let downKbps = 0;
  try {
    const t0 = now();
    const res = await f(`${url}?bytes=${PROBE_DOWN_BYTES}&${bust()}`, {
      cache: "no-store",
      signal,
    });
    const buf = await res.arrayBuffer();
    if (res.ok) downKbps = kbps(buf.byteLength, now() - t0);
  } catch (e) {
    if (signal?.aborted) throw e;
  }

  let upKbps = 0;
  try {
    const body = new Uint8Array(PROBE_UP_BYTES);
    const t0 = now();
    const res = await f(`${url}?${bust()}`, {
      method: "POST",
      body,
      headers: { "Content-Type": "application/octet-stream" },
      cache: "no-store",
      signal,
    });
    await res.arrayBuffer();
    if (res.ok) upKbps = kbps(PROBE_UP_BYTES, now() - t0);
  } catch (e) {
    if (signal?.aborted) throw e;
  }
  return { downKbps, upKbps, rttMs };
}
