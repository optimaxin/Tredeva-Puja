import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { CommandRunner, RunResult } from '../runner.js';

export interface FakeCall {
  cmd: string;
  args: string[];
}

/** An ffprobe JSON for a landscape H.264/AAC file. */
export const probeJson = (
  over: {
    width?: number;
    height?: number;
    duration?: string;
    fps?: string;
    audio?: boolean;
    video?: boolean;
    rotate?: number;
  } = {},
) => ({
  streams: [
    ...(over.video === false
      ? []
      : [
          {
            codec_type: 'video',
            codec_name: 'h264',
            width: over.width ?? 1920,
            height: over.height ?? 1080,
            avg_frame_rate: over.fps ?? '30000/1001',
            ...(over.rotate ? { side_data_list: [{ rotation: over.rotate }] } : {}),
          },
        ]),
    ...(over.audio === false ? [] : [{ codec_type: 'audio', codec_name: 'aac' }]),
  ],
  format: { duration: over.duration ?? '754.32' },
});

/**
 * A scripted stand-in for ffmpeg/ffprobe, so the whole pipeline (download, plan, encode, master, upload, cleanup) runs in unit
 * tests without ffmpeg. An "ffmpeg" call writes a finished VOD playlist and a few segment files where the real one would.
 */
export class FakeRunner implements CommandRunner {
  readonly calls: FakeCall[] = [];
  probe: unknown = probeJson();
  probeExit = 0;
  /** Rendition folder names (e.g. 'v720') whose ffmpeg run fails with exit 1. */
  failRenditions = new Set<string>();
  /** ffmpeg "succeeds" but writes no playlist. */
  writeNothing = false;
  segmentsPerRendition = 3;

  constructor(
    private readonly ffmpegPath = 'ffmpeg',
    private readonly ffprobePath = 'ffprobe',
  ) {}

  async run(cmd: string, args: readonly string[]): Promise<RunResult> {
    this.calls.push({ cmd, args: [...args] });
    if (cmd === this.ffprobePath) {
      return {
        code: this.probeExit,
        stdout: this.probeExit === 0 ? JSON.stringify(this.probe) : '',
        stderrTail: this.probeExit === 0 ? '' : 'Invalid data found when processing input',
      };
    }
    if (cmd !== this.ffmpegPath) return { code: 127, stdout: '', stderrTail: 'not found' };
    const playlist = args[args.length - 1]!;
    const name = dirname(playlist).split('/').pop()!;
    if (this.failRenditions.has(name))
      return { code: 1, stdout: '', stderrTail: `boom in ${name}` };
    if (!this.writeNothing) {
      await mkdir(dirname(playlist), { recursive: true });
      const segs = Array.from(
        { length: this.segmentsPerRendition },
        (_, i) => `seg_${String(i).padStart(5, '0')}.ts`,
      );
      for (const s of segs) await writeFile(`${dirname(playlist)}/${s}`, `ts-${name}-${s}`);
      await writeFile(
        playlist,
        [
          '#EXTM3U',
          '#EXT-X-VERSION:3',
          '#EXT-X-TARGETDURATION:6',
          ...segs.flatMap((s) => ['#EXTINF:6.000,', s]),
          '#EXT-X-ENDLIST',
          '',
        ].join('\n'),
      );
    }
    return { code: 0, stdout: '', stderrTail: '' };
  }
}
