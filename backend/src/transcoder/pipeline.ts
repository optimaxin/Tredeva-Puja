import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { RenditionRow } from '../db/schema/library.js';
import type { LibraryStorage } from '../modules/library/storage/library-storage.js';
import { buildFfmpegArgs } from './ffmpeg-args.js';
import { ffprobeArgs, parseFfprobe, PermanentTranscodeError, type ProbeResult } from './ffprobe.js';
import { buildMasterPlaylist } from './master-playlist.js';
import { clearPreviousOutput, uploadOutput } from './output-upload.js';
import { planRenditions, toRenditionRow, type PlannedRendition } from './renditions.js';
import type { CommandRunner } from './runner.js';

export interface PipelineDeps {
  storage: LibraryStorage;
  runner: CommandRunner;
  ffmpegPath: string;
  ffprobePath: string;
  /** Parent of the per-job temp directory; every job removes its own directory, success or not. */
  tmpRoot: string;
  /** Per rendition. */
  ffmpegTimeoutMs: number;
  maxSeconds: number;
  log?: (msg: string) => void;
}

export interface PipelineResult {
  durationSeconds: number;
  renditions: RenditionRow[];
  probe: ProbeResult;
}

const tail = (s: string, n = 600) => s.trim().slice(-n);

/** Source extension for the temp file name only (the key is server generated: `source.mp4|mov|webm`). */
const sourceExt = (key: string): string => /\.(mp4|mov|webm)$/.exec(key)?.[1] ?? 'bin';

/** A produced rendition must be a finished VOD playlist with at least one segment (ffmpeg can exit 0 on odd input). */
async function verifyRendition(dir: string): Promise<void> {
  let playlist: string;
  try {
    playlist = await readFile(join(dir, 'index.m3u8'), 'utf8');
  } catch {
    throw new Error('ffmpeg produced no playlist');
  }
  const segments = (await readdir(dir)).filter((f) => f.endsWith('.ts'));
  if (!playlist.includes('#EXT-X-ENDLIST') || segments.length === 0) {
    throw new Error('ffmpeg produced an incomplete playlist');
  }
}

/**
 * The whole job for one video: download the source, probe, plan (never upscale), encode each rendition in turn, write the
 * master playlist, replace the previous output in R2, remove the temp files. Throws `PermanentTranscodeError` when the
 * source can never work; any other error may be retried. It never publishes (decision 8): the caller records `ready`.
 */
export async function transcodeVideo(
  deps: PipelineDeps,
  input: { videoId: string; sourceKey: string },
): Promise<PipelineResult> {
  const log = deps.log ?? (() => undefined);
  await mkdir(deps.tmpRoot, { recursive: true });
  const workDir = await mkdtemp(join(deps.tmpRoot, `${input.videoId}-`));
  try {
    const sourcePath = join(workDir, `source.${sourceExt(input.sourceKey)}`);
    const outDir = join(workDir, 'out');
    await mkdir(outDir, { recursive: true });

    log('downloading source');
    await deps.storage.downloadToFile(input.sourceKey, sourcePath);

    const probeRun = await deps.runner.run(deps.ffprobePath, ffprobeArgs(sourcePath), {
      timeoutMs: 120_000,
    });
    if (probeRun.code !== 0) {
      throw new PermanentTranscodeError(
        `ffprobe could not read the file: ${tail(probeRun.stderrTail)}`,
      );
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(probeRun.stdout);
    } catch {
      throw new PermanentTranscodeError('ffprobe output was not JSON');
    }
    const probe = parseFfprobe(parsed, deps.maxSeconds);
    const planned: PlannedRendition[] = planRenditions(probe);
    log(`planned ${planned.map((r) => `${r.name}(${r.width}x${r.height})`).join(', ')}`);

    for (const rendition of planned) {
      const dir = join(outDir, rendition.name);
      await mkdir(dir, { recursive: true });
      const run = await deps.runner.run(
        deps.ffmpegPath,
        buildFfmpegArgs({
          inputPath: sourcePath,
          outDir: dir,
          rendition,
          sourceFps: probe.fps,
          hasAudio: probe.hasAudio,
        }),
        { timeoutMs: deps.ffmpegTimeoutMs },
      );
      if (run.code !== 0) {
        throw new Error(
          `ffmpeg failed for ${rendition.name} (exit ${run.code}): ${tail(run.stderrTail)}`,
        );
      }
      await verifyRendition(dir);
      log(`encoded ${rendition.name}`);
    }

    await writeFile(
      join(outDir, 'master.m3u8'),
      buildMasterPlaylist(planned, { hasAudio: probe.hasAudio, sourceFps: probe.fps }),
    );
    await clearPreviousOutput(deps.storage, input.videoId);
    const uploaded = await uploadOutput(
      deps.storage,
      input.videoId,
      outDir,
      planned.map((r) => r.name),
    );
    log(`uploaded ${uploaded} objects`);
    return {
      durationSeconds: probe.durationSeconds,
      renditions: planned.map(toRenditionRow),
      probe,
    };
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}
