import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { UnrecoverableError } from 'bullmq';
import { InMemoryLibraryStorage } from '../modules/library/storage/library-storage.js';
import { InMemoryLibraryRepository } from '../modules/library/testing/in-memory.js';
import { PermanentTranscodeError } from './ffprobe.js';
import { contentTypeFor } from './output-upload.js';
import { transcodeVideo, type PipelineDeps } from './pipeline.js';
import { FakeRunner, probeJson } from './testing/fake-runner.js';
import { handleTranscodeJob } from './transcode-handler.js';

const VIDEO = '11111111-1111-4111-8111-111111111111';
const SOURCE = `library-src/${VIDEO}/source.mp4`;

let tmp: string;
beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'pipeline-spec-'));
});
afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
});

function setup() {
  const storage = new InMemoryLibraryStorage();
  storage.upload(SOURCE, 1000, 'video/mp4');
  const runner = new FakeRunner();
  const deps: PipelineDeps = {
    storage,
    runner,
    ffmpegPath: 'ffmpeg',
    ffprobePath: 'ffprobe',
    tmpRoot: tmp,
    ffmpegTimeoutMs: 1000,
    maxSeconds: 6 * 3600,
  };
  return { storage, runner, deps };
}

describe('transcodeVideo with a fake runner (no ffmpeg)', () => {
  it('encodes the planned renditions in order and uploads master last with the right headers', async () => {
    const { storage, runner, deps } = setup();
    const puts: string[] = [];
    const realPut = storage.put.bind(storage);
    storage.put = (k, b, c, cc) => {
      puts.push(k);
      return realPut(k, b, c, cc);
    };
    const r = await transcodeVideo(deps, { videoId: VIDEO, sourceKey: SOURCE });

    expect(r.durationSeconds).toBe(755);
    expect(r.renditions.map((x) => x.name)).toEqual(['v480', 'v720', 'v1080']);
    // sequential encodes, one ffmpeg per rendition, after exactly one ffprobe
    const ffmpegCalls = runner.calls.filter((c) => c.cmd === 'ffmpeg');
    expect(runner.calls.filter((c) => c.cmd === 'ffprobe')).toHaveLength(1);
    expect(ffmpegCalls.map((c) => c.args[c.args.length - 1]!.split('/').slice(-2)[0])).toEqual([
      'v480',
      'v720',
      'v1080',
    ]);

    const keys = [...storage.objects.keys()].filter((k) => k.startsWith(`library/${VIDEO}/`));
    expect(keys).toContain(`library/${VIDEO}/master.m3u8`);
    expect(keys).toContain(`library/${VIDEO}/v720/index.m3u8`);
    expect(keys).toContain(`library/${VIDEO}/v1080/seg_00002.ts`);
    expect(keys.filter((k) => k.endsWith('.ts'))).toHaveLength(9);
    // the master is the very last object written
    expect(puts[puts.length - 1]).toBe(`library/${VIDEO}/master.m3u8`);
    // content types and cache headers
    const seg = storage.objects.get(`library/${VIDEO}/v720/seg_00000.ts`)!;
    expect(seg.contentType).toBe('video/mp2t');
    expect(seg.cacheControl).toBe('public, max-age=31536000, immutable');
    const master = storage.objects.get(`library/${VIDEO}/master.m3u8`)!;
    expect(master.contentType).toBe('application/vnd.apple.mpegurl');
    expect(master.cacheControl).toBe('public, max-age=60');
    expect(master.body.toString()).toContain('v1080/index.m3u8');
    // the private source is untouched, and the temp directory is gone
    expect(storage.objects.has(SOURCE)).toBe(true);
    expect(await readdir(tmp)).toEqual([]);
  });

  it('never upscales: a 720p source yields v480 and v720 only', async () => {
    const { storage, runner, deps } = setup();
    runner.probe = probeJson({ width: 1280, height: 720 });
    const r = await transcodeVideo(deps, { videoId: VIDEO, sourceKey: SOURCE });
    expect(r.renditions.map((x) => x.name)).toEqual(['v480', 'v720']);
    expect([...storage.objects.keys()].some((k) => k.includes('v1080'))).toBe(false);
  });

  it('replaces a previous encode but keeps the poster and the public marker', async () => {
    const { storage, deps } = setup();
    storage.upload(`library/${VIDEO}/v1080/seg_00099.ts`, 5, 'video/mp2t');
    storage.upload(`library/${VIDEO}/master.m3u8`, 5, 'x');
    storage.upload(`library/${VIDEO}/poster-abcd1234.jpg`, 5, 'image/jpeg');
    storage.upload(`library/${VIDEO}/.public`, 0, 'application/octet-stream');
    deps.storage = storage;
    const probe = (deps.runner as FakeRunner).probe;
    (deps.runner as FakeRunner).probe = {
      ...(probe as object),
      ...probeJson({ width: 1280, height: 720 }),
    };
    await transcodeVideo(deps, { videoId: VIDEO, sourceKey: SOURCE });
    expect(storage.objects.has(`library/${VIDEO}/v1080/seg_00099.ts`)).toBe(false);
    expect(storage.objects.has(`library/${VIDEO}/poster-abcd1234.jpg`)).toBe(true);
    expect(storage.objects.has(`library/${VIDEO}/.public`)).toBe(true);
  });

  it('uploads nothing and cleans up when one rendition fails; the master is never written', async () => {
    const { storage, runner, deps } = setup();
    runner.failRenditions.add('v720');
    await expect(transcodeVideo(deps, { videoId: VIDEO, sourceKey: SOURCE })).rejects.toThrow(
      /v720.*boom/s,
    );
    expect([...storage.objects.keys()].filter((k) => k.startsWith('library/'))).toEqual([]);
    expect(await readdir(tmp)).toEqual([]);
  });

  it('rejects an ffmpeg that exits 0 without a finished playlist', async () => {
    const { runner, deps } = setup();
    runner.writeNothing = true;
    await expect(transcodeVideo(deps, { videoId: VIDEO, sourceKey: SOURCE })).rejects.toThrow(
      /no playlist/,
    );
  });

  it('treats an unreadable or video-less source as permanent', async () => {
    const a = setup();
    a.runner.probeExit = 1;
    await expect(
      transcodeVideo(a.deps, { videoId: VIDEO, sourceKey: SOURCE }),
    ).rejects.toBeInstanceOf(PermanentTranscodeError);
    const b = setup();
    b.runner.probe = probeJson({ video: false });
    await expect(
      transcodeVideo(b.deps, { videoId: VIDEO, sourceKey: SOURCE }),
    ).rejects.toBeInstanceOf(PermanentTranscodeError);
    expect(await readdir(tmp)).toEqual([]);
  });

  it('knows only playlist and segment content types', () => {
    expect(contentTypeFor('v1/index.m3u8').contentType).toBe('application/vnd.apple.mpegurl');
    expect(() => contentTypeFor('v1/readme.txt')).toThrow();
  });
});

describe('handleTranscodeJob (claim, run, record)', () => {
  function jobKit() {
    const repo = new InMemoryLibraryRepository();
    const video = repo.seedVideo({
      slug: 'v',
      status: 'processing',
      sourceKey: SOURCE,
    });
    const job = {
      id: '22222222-2222-4222-8222-222222222222',
      videoId: video.id,
      state: 'queued' as const,
      attempts: 0,
      lastError: null,
      sourceKey: SOURCE,
      requestedBy: null,
      queuedAt: new Date(),
      startedAt: null,
      finishedAt: null,
      createdAt: new Date(),
    };
    repo.jobs.set(job.id, job);
    const ok = {
      durationSeconds: 120,
      renditions: [
        { name: 'v480', height: 480, width: 854, videoBitrate: 1_000_000, bandwidth: 1_300_000 },
      ],
    };
    return { repo, video, job, ok };
  }

  it('marks the video ready with duration and renditions, never published', async () => {
    const { repo, video, job, ok } = jobKit();
    await handleTranscodeJob(
      { repo, run: () => Promise.resolve(ok) },
      { videoId: video.id, jobId: job.id },
      { isFinalAttempt: false },
    );
    const v = repo.videos.get(video.id)!;
    expect(v).toMatchObject({ status: 'ready', durationSeconds: 120, publishedAt: null });
    expect(v.renditions).toHaveLength(1);
    expect(repo.jobs.get(job.id)).toMatchObject({ state: 'succeeded', attempts: 1 });
  });

  it('a transient failure re-queues the job; the last attempt fails the video with the reason', async () => {
    const { repo, video, job } = jobKit();
    const boom = () => Promise.reject(new Error('ffmpeg failed for v720 (exit 1)'));
    await expect(
      handleTranscodeJob(
        { repo, run: boom },
        { videoId: video.id, jobId: job.id },
        { isFinalAttempt: false },
      ),
    ).rejects.toThrow(/ffmpeg failed/);
    expect(repo.videos.get(video.id)!.status).toBe('processing');
    expect(repo.jobs.get(job.id)).toMatchObject({
      state: 'queued',
      lastError: expect.stringContaining('v720') as string,
    });
    await expect(
      handleTranscodeJob(
        { repo, run: boom },
        { videoId: video.id, jobId: job.id },
        { isFinalAttempt: true },
      ),
    ).rejects.toThrow();
    expect(repo.videos.get(video.id)).toMatchObject({
      status: 'failed',
      failureReason: expect.stringContaining('v720') as string,
    });
    expect(repo.jobs.get(job.id)!.state).toBe('failed');
  });

  it('a permanent source problem fails at once and tells BullMQ not to retry', async () => {
    const { repo, video, job } = jobKit();
    await expect(
      handleTranscodeJob(
        {
          repo,
          run: () => Promise.reject(new PermanentTranscodeError('the file has no video stream')),
        },
        { videoId: video.id, jobId: job.id },
        { isFinalAttempt: false },
      ),
    ).rejects.toBeInstanceOf(UnrecoverableError);
    expect(repo.videos.get(video.id)).toMatchObject({
      status: 'failed',
      failureReason: 'the file has no video stream',
    });
  });

  it('skips a job that is finished, superseded, unknown or malformed', async () => {
    const { repo, video, job, ok } = jobKit();
    const run = vi.fn(() => Promise.resolve(ok));
    await handleTranscodeJob(
      { repo, run },
      { videoId: video.id, jobId: '33333333-3333-4333-8333-333333333333' },
      { isFinalAttempt: false },
    );
    repo.jobs.get(job.id)!.state = 'succeeded';
    await handleTranscodeJob(
      { repo, run },
      { videoId: video.id, jobId: job.id },
      { isFinalAttempt: false },
    );
    repo.jobs.get(job.id)!.state = 'queued';
    repo.videos.set(video.id, { ...repo.videos.get(video.id)!, status: 'draft' });
    await handleTranscodeJob(
      { repo, run },
      { videoId: video.id, jobId: job.id },
      { isFinalAttempt: false },
    );
    expect(run).not.toHaveBeenCalled();
    await expect(
      handleTranscodeJob({ repo, run }, { videoId: 'nope' }, { isFinalAttempt: false }),
    ).rejects.toBeInstanceOf(UnrecoverableError);
  });

  it('discards the result when the video stopped processing meanwhile (e.g. deleted or reset)', async () => {
    const { repo, video, job, ok } = jobKit();
    const run = () => {
      repo.videos.set(video.id, { ...repo.videos.get(video.id)!, status: 'draft' });
      return Promise.resolve(ok);
    };
    await handleTranscodeJob(
      { repo, run },
      { videoId: video.id, jobId: job.id },
      { isFinalAttempt: false },
    );
    expect(repo.videos.get(video.id)!.status).toBe('draft');
  });
});
