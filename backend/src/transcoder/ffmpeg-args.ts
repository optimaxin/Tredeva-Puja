import { gopFrames, outputFps, SEGMENT_SECONDS, type PlannedRendition } from './renditions.js';

export interface FfmpegJob {
  inputPath: string;
  /** Rendition folder, e.g. `<tmp>/out/v720` (must exist). */
  outDir: string;
  rendition: PlannedRendition;
  sourceFps: number;
  hasAudio: boolean;
}

/**
 * One ffmpeg run = one rendition as VOD HLS: H.264 Main, AAC 128k, 6 s MPEG-TS segments, constant frame rate with the GOP
 * equal to one segment (`-g`, `-keyint_min`, no scene-cut keyframes) so segments start on keyframes in every rendition.
 * Returned as an argv array: it is never joined into a shell string, and a path can never become an option.
 */
export function buildFfmpegArgs(job: FfmpegJob): string[] {
  const { rendition: r } = job;
  const fps = outputFps(job.sourceFps);
  const gop = gopFrames(fps);
  const args = [
    '-hide_banner',
    '-nostdin',
    '-y',
    '-i',
    job.inputPath,
    '-map',
    '0:v:0',
    ...(job.hasAudio ? ['-map', '0:a:0'] : []),
    '-vf',
    `scale=-2:${r.height}`,
    '-c:v',
    'libx264',
    '-profile:v',
    'main',
    '-level:v',
    '4.0',
    '-preset',
    'veryfast',
    '-pix_fmt',
    'yuv420p',
    '-b:v',
    `${r.videoKbps}k`,
    '-maxrate',
    `${Math.round(r.videoKbps * 1.07)}k`,
    '-bufsize',
    `${Math.round(r.videoKbps * 1.5)}k`,
    '-r',
    String(fps),
    '-g',
    String(gop),
    '-keyint_min',
    String(gop),
    '-sc_threshold',
    '0',
    ...(job.hasAudio
      ? ['-c:a', 'aac', '-b:a', `${r.audioKbps}k`, '-ac', '2', '-ar', '48000']
      : ['-an']),
    '-f',
    'hls',
    '-hls_time',
    String(SEGMENT_SECONDS),
    '-hls_playlist_type',
    'vod',
    '-hls_list_size',
    '0',
    '-hls_segment_type',
    'mpegts',
    '-hls_flags',
    'independent_segments',
    '-hls_segment_filename',
    `${job.outDir}/seg_%05d.ts`,
    `${job.outDir}/index.m3u8`,
  ];
  return args;
}
