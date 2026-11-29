/** What the planner needs to know about a source video (pure parsing of `ffprobe -print_format json -show_format -show_streams`). */
export interface ProbeResult {
  /** Rounded UP to whole seconds (the library stores whole seconds; markers may reach the last one). */
  durationSeconds: number;
  /** Display size AFTER rotation metadata is applied (ffmpeg autorotates). */
  width: number;
  height: number;
  fps: number;
  hasAudio: boolean;
  videoCodec: string;
}

/** The source is unusable and trying again cannot help (no video stream, unreadable duration, too long). */
export class PermanentTranscodeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PermanentTranscodeError';
  }
}

interface RawStream {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  avg_frame_rate?: string;
  r_frame_rate?: string;
  duration?: string;
  disposition?: { attached_pic?: number };
  tags?: { rotate?: string };
  side_data_list?: { rotation?: number }[];
}
interface RawProbe {
  streams?: RawStream[];
  format?: { duration?: string };
}

const rate = (s: string | undefined): number | null => {
  if (!s) return null;
  const [n, d] = s.split('/');
  const num = Number(n);
  const den = d === undefined ? 1 : Number(d);
  if (!Number.isFinite(num) || !Number.isFinite(den) || den === 0 || num <= 0) return null;
  return num / den;
};

export function parseFfprobe(json: unknown, maxSeconds = 6 * 3600): ProbeResult {
  if (typeof json !== 'object' || json === null) {
    throw new PermanentTranscodeError('ffprobe returned nothing readable');
  }
  const probe = json as RawProbe;
  const streams = Array.isArray(probe.streams) ? probe.streams : [];
  const video = streams.find(
    (s) =>
      s.codec_type === 'video' &&
      s.disposition?.attached_pic !== 1 &&
      Number.isInteger(s.width) &&
      Number.isInteger(s.height) &&
      (s.width ?? 0) > 0 &&
      (s.height ?? 0) > 0,
  );
  if (!video) throw new PermanentTranscodeError('the file has no video stream');
  const durationRaw = Number(probe.format?.duration ?? video.duration);
  if (!Number.isFinite(durationRaw) || durationRaw <= 0) {
    throw new PermanentTranscodeError('the video duration could not be read');
  }
  const durationSeconds = Math.ceil(durationRaw);
  if (durationSeconds > maxSeconds) {
    throw new PermanentTranscodeError(`the video is longer than ${maxSeconds / 3600} hours`);
  }
  const rotation = Math.abs(
    Number(
      video.side_data_list?.find((d) => typeof d.rotation === 'number')?.rotation ??
        video.tags?.rotate ??
        0,
    ),
  );
  const swap = rotation % 180 === 90;
  const w = video.width!;
  const h = video.height!;
  return {
    durationSeconds,
    width: swap ? h : w,
    height: swap ? w : h,
    fps: rate(video.avg_frame_rate) ?? rate(video.r_frame_rate) ?? 25,
    hasAudio: streams.some((s) => s.codec_type === 'audio'),
    videoCodec: video.codec_name ?? 'unknown',
  };
}

export const ffprobeArgs = (inputPath: string): string[] => [
  '-v',
  'error',
  '-print_format',
  'json',
  '-show_format',
  '-show_streams',
  inputPath,
];
