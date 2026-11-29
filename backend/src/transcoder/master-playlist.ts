import { outputFps, type PlannedRendition } from './renditions.js';

/**
 * The master playlist. Every URI is RELATIVE (`v720/index.m3u8`), which is what lets one path token cover the whole video
 * (docs/PHASE8_CONTRACT.md, decision 9: no playlist rewriting). Lowest bandwidth first.
 */
export function buildMasterPlaylist(
  renditions: readonly PlannedRendition[],
  opts: { hasAudio: boolean; sourceFps: number },
): string {
  const codecs = opts.hasAudio ? 'avc1.4d4028,mp4a.40.2' : 'avc1.4d4028';
  const fps = outputFps(opts.sourceFps).toFixed(3);
  const lines = ['#EXTM3U', '#EXT-X-VERSION:3', '#EXT-X-INDEPENDENT-SEGMENTS'];
  for (const r of [...renditions].sort((a, b) => a.bandwidth - b.bandwidth)) {
    lines.push(
      `#EXT-X-STREAM-INF:BANDWIDTH=${r.bandwidth},AVERAGE-BANDWIDTH=${r.averageBandwidth},RESOLUTION=${r.width}x${r.height},CODECS="${codecs}",FRAME-RATE=${fps}`,
      `${r.name}/index.m3u8`,
    );
  }
  return `${lines.join('\n')}\n`;
}
