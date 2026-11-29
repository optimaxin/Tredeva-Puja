import type { RenditionRow } from '../db/schema/library.js';
import type { ProbeResult } from './ffprobe.js';

export const SEGMENT_SECONDS = 6;
export const AUDIO_KBPS = 128;

/** The ladder (docs/PHASE8_CONTRACT.md, decision 6): output folders v480 / v720 / v1080. */
export const LADDER = [
  { name: 'v480', height: 480, videoKbps: 1000 },
  { name: 'v720', height: 720, videoKbps: 2500 },
  { name: 'v1080', height: 1080, videoKbps: 5000 },
] as const;

export interface PlannedRendition {
  name: string;
  width: number;
  height: number;
  videoKbps: number;
  audioKbps: number;
  /** Peak, as declared in the master playlist. */
  bandwidth: number;
  averageBandwidth: number;
}

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

/** Constant output frame rate (so `-g` is an exact number of frames per segment): the source's, within 15..30. */
export const outputFps = (sourceFps: number): number =>
  Math.min(30, Math.max(15, Math.round(sourceFps)));

/** Frames per segment: the GOP length, so every segment starts on a keyframe and rendition switching is clean. */
export const gopFrames = (fps: number, segmentSeconds = SEGMENT_SECONDS): number =>
  Math.round(fps * segmentSeconds);

function plan(
  name: string,
  height: number,
  videoKbps: number,
  probe: ProbeResult,
): PlannedRendition {
  const width = even((probe.width / probe.height) * height);
  const audioKbps = probe.hasAudio ? AUDIO_KBPS : 0;
  return {
    name,
    width,
    height,
    videoKbps,
    audioKbps,
    bandwidth: Math.round((videoKbps * 1.07 + audioKbps) * 1000 * 1.05),
    averageBandwidth: (videoKbps + audioKbps) * 1000,
  };
}

/**
 * Renditions to produce: every ladder step at or below the source height, NEVER above it (no upscaling). A source smaller
 * than 480 gets one rendition at its own (even) height in the `v480` slot, with the bitrate scaled to the pixel count.
 */
export function planRenditions(probe: ProbeResult): PlannedRendition[] {
  const steps = LADDER.filter((l) => l.height <= probe.height);
  if (steps.length > 0) return steps.map((l) => plan(l.name, l.height, l.videoKbps, probe));
  // Floor, not round: an odd source height must not be rounded UP into an upscale.
  const height = Math.max(2, Math.floor(probe.height / 2) * 2);
  const kbps = Math.max(150, Math.round(LADDER[0].videoKbps * (height / LADDER[0].height) ** 2));
  return [plan(LADDER[0].name, height, kbps, probe)];
}

export const toRenditionRow = (r: PlannedRendition): RenditionRow => ({
  name: r.name,
  height: r.height,
  width: r.width,
  videoBitrate: r.videoKbps * 1000,
  bandwidth: r.bandwidth,
});
