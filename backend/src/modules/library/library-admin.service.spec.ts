import { TRANSCODE_JOB } from './constants.js';
import { slugFromTitle } from './library-admin.service.js';
import {
  ADMIN,
  JPEG,
  META,
  PNG,
  createLibraryKit,
  seedReady,
  type LibraryKit,
} from './testing/kit.js';

const code = async (
  p: Promise<unknown>,
): Promise<{ code?: string; details?: unknown } | undefined> => {
  try {
    await p;
    return undefined;
  } catch (err) {
    return (err as { getResponse(): { code?: string; details?: unknown } }).getResponse();
  }
};
const create = (k: LibraryKit, over: Record<string, unknown> = {}) =>
  k.admin.create(
    ADMIN,
    {
      slug: 'ganesh-puja',
      titleEn: 'Ganesh Puja',
      titleHi: 'गणेश पूजा',
      descriptionEn: null,
      descriptionHi: null,
      deityId: null,
      pujaTypeId: null,
      festivalId: null,
      difficulty: 'beginner',
      access: 'premium',
      ...over,
    },
    META,
  );
const MB = 1024 * 1024;

describe('admin: metadata', () => {
  it('creates a draft, audits it, and refuses a taken slug or an unknown reference', async () => {
    const k = createLibraryKit();
    const v = await create(k);
    expect(v).toMatchObject({
      slug: 'ganesh-puja',
      status: 'draft',
      access: 'premium',
      transcode: null,
    });
    expect(k.repo.audits).toHaveLength(1);
    expect(k.repo.audits[0]).toMatchObject({
      action: 'library.video.create',
      targetType: 'library_video',
      actorId: ADMIN.id,
    });
    expect((await code(create(k)))?.code).toBe('SLUG_TAKEN');
    expect(
      (await code(create(k, { slug: 'x', deityId: '99999999-9999-4999-8999-999999999999' })))?.code,
    ).toBe('BAD_REFERENCE');
    expect(k.repo.audits).toHaveLength(1);
  });

  it('derives a unique slug from titleEn when none is given (suffix on collision), and refuses a taken explicit slug', async () => {
    const k = createLibraryKit();
    const body = (over: Record<string, unknown> = {}) => ({
      titleEn: 'Ganesh Puja (Vidhi)!',
      titleHi: 'गणेश पूजा',
      descriptionEn: null,
      descriptionHi: null,
      deityId: null,
      pujaTypeId: null,
      festivalId: null,
      difficulty: 'beginner' as const,
      access: 'premium' as const,
      ...over,
    });
    expect((await k.admin.create(ADMIN, body(), META)).slug).toBe('ganesh-puja-vidhi');
    expect((await k.admin.create(ADMIN, body(), META)).slug).toBe('ganesh-puja-vidhi-2');
    expect((await k.admin.create(ADMIN, body(), META)).slug).toBe('ganesh-puja-vidhi-3');
    expect((await k.admin.create(ADMIN, body({ titleEn: 'गणेश' }), META)).slug).toBe('video');
    expect((await k.admin.create(ADMIN, body({ slug: 'mine' }), META)).slug).toBe('mine');
    expect((await code(k.admin.create(ADMIN, body({ slug: 'mine' }), META)))?.code).toBe(
      'SLUG_TAKEN',
    );
    expect(k.repo.audits).toHaveLength(5);
    expect(slugFromTitle('  Café -- Ünïcode 108  ')).toBe('cafe-unicode-108');
    expect(slugFromTitle('x'.repeat(200)).length).toBe(70);
    expect(slugFromTitle('---')).toBe('video');
  });

  it('a poster can be set on a draft with no source yet', async () => {
    const k = createLibraryKit();
    const v = await create(k, { slug: 'early-poster' });
    const r = await k.admin.setPoster(ADMIN, v.id, JPEG, 'image/jpeg', META);
    expect(r.posterKey).toContain(`library/${v.id}/poster-`);
    expect(k.repo.videos.get(v.id)).toMatchObject({ status: 'draft', sourceKey: null });
  });

  it('writes nothing when the audit row cannot be written (same transaction)', async () => {
    const k = createLibraryKit();
    k.repo.auditFault = new Error('audit down');
    await expect(create(k)).rejects.toThrow('audit down');
    expect(k.repo.videos.size).toBe(0);
  });

  it('a published video keeps its slug and its required fields, but may change access (marker follows)', async () => {
    const k = createLibraryKit();
    const v = seedReady(k, 'live-one', { access: 'free' });
    await k.admin.publish(ADMIN, v.id, META);
    expect(k.storage.objects.has(`library/${v.id}/.public`)).toBe(true);
    expect((await code(k.admin.update(ADMIN, v.id, { slug: 'renamed' }, META)))?.code).toBe(
      'VIDEO_PUBLISHED',
    );
    const blank = await code(k.admin.update(ADMIN, v.id, { titleEn: '  ' }, META));
    expect(blank?.code).toBe('PUBLISH_REQUIREMENTS_UNMET');
    await k.admin.update(ADMIN, v.id, { access: 'premium' }, META);
    expect(k.storage.objects.has(`library/${v.id}/.public`)).toBe(false);
  });

  it('delete refuses a published video, otherwise removes the row and every stored object', async () => {
    const k = createLibraryKit();
    const v = seedReady(k, 'gone');
    k.storage.upload(`library/${v.id}/master.m3u8`, 5, 'x');
    k.storage.upload(`library/${v.id}/v480/seg_00000.ts`, 5, 'x');
    k.storage.upload(`library-src/${v.id}/source.mp4`, 5, 'video/mp4');
    k.storage.upload(`library/${'f'.repeat(8)}-other/master.m3u8`, 5, 'x');
    await k.admin.remove(ADMIN, v.id, META);
    expect(k.repo.videos.has(v.id)).toBe(false);
    expect([...k.storage.objects.keys()].filter((x) => x.includes(v.id))).toEqual([]);
    expect(k.storage.objects.size).toBe(1);
    const p = seedReady(k, 'pub');
    await k.admin.publish(ADMIN, p.id, META);
    expect((await code(k.admin.remove(ADMIN, p.id, META)))?.code).toBe('VIDEO_PUBLISHED');
    expect(
      (await code(k.admin.remove(ADMIN, '00000000-0000-4000-8000-00000000dead', META)))?.code,
    ).toBe('VIDEO_NOT_FOUND');
  });
});

describe('admin: upload -> confirm -> transcode job', () => {
  it('upload-url pins the content type, generates the key server side and never takes a name from the client', async () => {
    const k = createLibraryKit();
    const v = await create(k);
    const r = await k.admin.uploadUrl(
      ADMIN,
      v.id,
      { contentType: 'video/quicktime', sizeBytes: 10 * MB },
      META,
    );
    expect(k.storage.presigned).toEqual([
      {
        key: `library-src/${v.id}/source.mov`,
        contentType: 'video/quicktime',
        expiresSeconds: 3600,
      },
    ]);
    expect(r).toMatchObject({ method: 'PUT', headers: { 'Content-Type': 'video/quicktime' } });
    expect(k.repo.videos.get(v.id)).toMatchObject({
      status: 'uploading',
      sourceKey: `library-src/${v.id}/source.mov`,
      sourceContentType: 'video/quicktime',
      sourceSizeBytes: 10 * MB,
    });
    expect(k.repo.audits.at(-1)!.action).toBe('library.video.upload-url');
  });

  it('413 over the cap, 415 for any other type, 503 without storage; nothing changes on refusal', async () => {
    const k = createLibraryKit({ maxSourceBytes: 100 * MB });
    const v = await create(k);
    expect(
      (
        await code(
          k.admin.uploadUrl(ADMIN, v.id, { contentType: 'video/mp4', sizeBytes: 101 * MB }, META),
        )
      )?.code,
    ).toBe('UPLOAD_TOO_LARGE');
    for (const t of ['video/x-matroska', 'application/zip', 'video/mp4; codecs=x', 'image/png']) {
      expect(
        (await code(k.admin.uploadUrl(ADMIN, v.id, { contentType: t, sizeBytes: 5 }, META)))?.code,
      ).toBe('UPLOAD_TYPE_UNSUPPORTED');
    }
    expect(k.repo.videos.get(v.id)!.status).toBe('draft');
    expect(k.storage.presigned).toHaveLength(0);
    const off = createLibraryKit();
    off.storage.isConfigured = () => false;
    const w = await create(off);
    expect(
      (
        await code(
          off.admin.uploadUrl(ADMIN, w.id, { contentType: 'video/mp4', sizeBytes: 5 }, META),
        )
      )?.code,
    ).toBe('LIBRARY_NOT_CONFIGURED');
  });

  it('a video being processed or published cannot get a new upload URL; a failed one can', async () => {
    const k = createLibraryKit();
    const ready = seedReady(k, 'r');
    expect(
      (
        await code(
          k.admin.uploadUrl(ADMIN, ready.id, { contentType: 'video/mp4', sizeBytes: 5 }, META),
        )
      )?.code,
    ).toBe('INVALID_TRANSITION');
    const failed = k.repo.seedVideo({ slug: 'f', status: 'failed' });
    await k.admin.uploadUrl(ADMIN, failed.id, { contentType: 'video/mp4', sizeBytes: 5 }, META);
    expect(k.repo.videos.get(failed.id)!.status).toBe('uploading');
  });

  let n = 0;
  async function uploaded(k: LibraryKit, sizeBytes = 10 * MB) {
    const v = await create(k, { slug: `up-${++n}` });
    await k.admin.uploadUrl(ADMIN, v.id, { contentType: 'video/mp4', sizeBytes }, META);
    return v;
  }

  it('confirm: HEAD ok -> processing, one queued job, one queue message with a stable job id', async () => {
    const k = createLibraryKit();
    const v = await uploaded(k);
    k.storage.upload(`library-src/${v.id}/source.mp4`, 10 * MB, 'video/mp4');
    const r = await k.admin.confirmUpload(ADMIN, v.id, META);
    expect(r).toMatchObject({ status: 'processing', transcode: { state: 'queued', attempts: 0 } });
    const job = [...k.repo.jobs.values()][0]!;
    expect(k.queue.added).toEqual([
      {
        name: TRANSCODE_JOB,
        data: { videoId: v.id, jobId: job.id },
        opts: {
          jobId: `transcode-${job.id}`,
          attempts: 3,
          backoff: { type: 'exponential', delayMs: 60_000 },
        },
      },
    ]);
    expect(k.repo.audits.at(-1)!.action).toBe('library.video.confirm-upload');
    // confirming again is refused, not duplicated
    expect((await code(k.admin.confirmUpload(ADMIN, v.id, META)))?.code).toBe('INVALID_TRANSITION');
    expect(k.queue.added).toHaveLength(1);
  });

  it('confirm: 409 UPLOAD_NOT_FOUND when the object is not in storage', async () => {
    const k = createLibraryKit();
    const v = await uploaded(k);
    expect((await code(k.admin.confirmUpload(ADMIN, v.id, META)))?.code).toBe('UPLOAD_NOT_FOUND');
    expect(k.repo.videos.get(v.id)!.status).toBe('uploading');
    expect(k.queue.added).toHaveLength(0);
  });

  it('confirm: an oversized or wrong-type object is deleted and the video goes back to draft', async () => {
    const k = createLibraryKit({ maxSourceBytes: 100 * MB });
    const big = await uploaded(k, 5 * MB);
    k.storage.upload(`library-src/${big.id}/source.mp4`, 500 * MB, 'video/mp4');
    expect((await code(k.admin.confirmUpload(ADMIN, big.id, META)))?.code).toBe('UPLOAD_TOO_LARGE');
    expect(k.storage.objects.has(`library-src/${big.id}/source.mp4`)).toBe(false);
    expect(k.repo.videos.get(big.id)).toMatchObject({ status: 'draft', sourceKey: null });

    const bad = await uploaded(k, 5 * MB);
    k.storage.upload(`library-src/${bad.id}/source.mp4`, 5 * MB, 'application/zip');
    expect((await code(k.admin.confirmUpload(ADMIN, bad.id, META)))?.code).toBe(
      'UPLOAD_TYPE_UNSUPPORTED',
    );
    expect(k.storage.objects.has(`library-src/${bad.id}/source.mp4`)).toBe(false);
    expect(k.queue.added).toHaveLength(0);
  });

  it('a lost queue message is not an error: the job stays queued and the reconcile pushes it again', async () => {
    const k = createLibraryKit();
    const v = await uploaded(k);
    k.storage.upload(`library-src/${v.id}/source.mp4`, 5, 'video/mp4');
    k.queue.failNext = true;
    const r = await k.admin.confirmUpload(ADMIN, v.id, META);
    expect(r.status).toBe('processing');
    expect(k.queue.added).toHaveLength(0);
    k.time.now = new Date(k.time.now.getTime() + 10 * 60_000);
    expect(await k.jobs.reconcile()).toMatchObject({ requeued: 1 });
    expect(k.queue.added).toHaveLength(1);
  });

  it('retry-transcode: only failed or ready, makes a fresh job', async () => {
    const k = createLibraryKit();
    const v = k.repo.seedVideo({
      slug: 'x',
      status: 'failed',
      sourceKey: `library-src/q/source.mp4`,
      failureReason: 'boom',
    });
    const r = await k.admin.retryTranscode(ADMIN, v.id, META);
    expect(r).toMatchObject({
      status: 'processing',
      failureReason: null,
      transcode: { state: 'queued' },
    });
    expect(k.queue.added).toHaveLength(1);
    expect((await code(k.admin.retryTranscode(ADMIN, v.id, META)))?.code).toBe(
      'INVALID_TRANSITION',
    );
    const draft = k.repo.seedVideo({ slug: 'd', status: 'draft' });
    expect((await code(k.admin.retryTranscode(ADMIN, draft.id, META)))?.code).toBe(
      'INVALID_TRANSITION',
    );
  });
});

describe('admin: markers and poster', () => {
  const body = (markers: object[]) => ({ markers }) as never;

  it('replaces the full set, returns steps and mantras, audits the counts', async () => {
    const k = createLibraryKit();
    const v = seedReady(k, 'm');
    const r = await k.admin.setMarkers(
      ADMIN,
      v.id,
      body([
        { kind: 'step', startMs: 0, endMs: null, titleHi: 'क', titleEn: 'k' },
        {
          kind: 'mantra',
          startMs: 1000,
          endMs: 5000,
          textHi: 'ॐ',
          textEn: null,
          transliteration: 'om',
        },
      ]),
      META,
    );
    expect(r.steps).toHaveLength(1);
    expect(r.mantras).toEqual([
      expect.objectContaining({ startMs: 1000, endMs: 5000, transliteration: 'om' }),
    ]);
    expect(k.repo.audits.at(-1)).toMatchObject({
      action: 'library.video.markers',
      after: expect.objectContaining({ steps: 1, mantras: 1 }) as object,
    });
    // replace again with nothing
    expect(await k.admin.setMarkers(ADMIN, v.id, body([]), META)).toEqual({
      steps: [],
      mantras: [],
    });
  });

  it('422 MARKERS_INVALID lists the problems and stores nothing', async () => {
    const k = createLibraryKit();
    const v = seedReady(k, 'm');
    const before = structuredClone(k.repo.markers.get(v.id));
    const e = await code(
      k.admin.setMarkers(
        ADMIN,
        v.id,
        body([
          {
            kind: 'mantra',
            startMs: 0,
            endMs: 5000,
            textHi: 'a',
            textEn: null,
            transliteration: null,
          },
          {
            kind: 'mantra',
            startMs: 3000,
            endMs: 9000,
            textHi: 'b',
            textEn: null,
            transliteration: null,
          },
          { kind: 'step', startMs: 700_000, endMs: null, titleHi: 'क', titleEn: 'k' },
        ]),
        META,
      ),
    );
    expect(e?.code).toBe('MARKERS_INVALID');
    expect((e?.details as { problems: unknown[] }).problems).toHaveLength(2);
    expect(k.repo.markers.get(v.id)).toEqual(before);
    expect(k.repo.audits).toHaveLength(0);
  });

  it('poster: checks magic bytes against the declared type, stores a content-addressed immutable key, drops the old one', async () => {
    const k = createLibraryKit();
    const v = seedReady(k, 'p', { posterKey: null });
    const r = await k.admin.setPoster(ADMIN, v.id, JPEG, 'image/jpeg', META);
    expect(r.posterKey).toMatch(new RegExp(`^library/${v.id}/poster-[0-9a-f]{8}\\.jpg$`));
    expect(r.posterUrl).toBe(`https://cdn.test/v/${v.id}/${r.posterKey.split('/').pop()!}`);
    expect(k.storage.objects.get(r.posterKey)).toMatchObject({
      contentType: 'image/jpeg',
      cacheControl: 'public, max-age=31536000, immutable',
    });
    const second = await k.admin.setPoster(ADMIN, v.id, PNG, 'image/png', META);
    expect(second.posterKey.endsWith('.png')).toBe(true);
    expect(k.storage.objects.has(r.posterKey)).toBe(false);
    expect(k.repo.videos.get(v.id)!.posterKey).toBe(second.posterKey);
  });

  it('poster refusals: wrong type for the bytes, not an image, too large, not a buffer', async () => {
    const k = createLibraryKit();
    const v = seedReady(k, 'p');
    expect((await code(k.admin.setPoster(ADMIN, v.id, JPEG, 'image/png', META)))?.code).toBe(
      'UNSUPPORTED_FILE_TYPE',
    );
    expect(
      (await code(k.admin.setPoster(ADMIN, v.id, Buffer.from('hello'), 'image/jpeg', META)))?.code,
    ).toBe('UNSUPPORTED_FILE_TYPE');
    expect((await code(k.admin.setPoster(ADMIN, v.id, {}, 'image/jpeg', META)))?.code).toBe(
      'UNSUPPORTED_FILE_TYPE',
    );
    const big = Buffer.concat([JPEG, Buffer.alloc(2 * MB)]);
    expect((await code(k.admin.setPoster(ADMIN, v.id, big, 'image/jpeg', META)))?.code).toBe(
      'FILE_TOO_LARGE',
    );
    expect(
      (
        await code(
          k.admin.setPoster(
            ADMIN,
            '00000000-0000-4000-8000-00000000dead',
            JPEG,
            'image/jpeg',
            META,
          ),
        )
      )?.code,
    ).toBe('VIDEO_NOT_FOUND');
    expect(k.storage.objects.size).toBe(0);
  });
});

describe('admin: publish / unpublish / preview', () => {
  it('publish needs ready + both-language title & description + a step marker + a poster; lists what is missing', async () => {
    const k = createLibraryKit();
    const v = k.repo.seedVideo({ slug: 'bare', status: 'processing', titleEn: 'T', titleHi: 'ट' });
    const e = await code(k.admin.publish(ADMIN, v.id, META));
    expect(e?.code).toBe('PUBLISH_REQUIREMENTS_UNMET');
    expect((e?.details as { missing: string[] }).missing.sort()).toEqual(
      ['descriptions', 'poster', 'ready', 'steps'].sort(),
    );
    expect(k.repo.audits).toHaveLength(0);
    expect(k.repo.videos.get(v.id)!.status).toBe('processing');
  });

  it('publish sets published_at, writes the public marker for a free video only, and is idempotent', async () => {
    const k = createLibraryKit();
    const free = seedReady(k, 'free-one', { access: 'free' });
    const prem = seedReady(k, 'prem-one', { access: 'premium' });
    const r = await k.admin.publish(ADMIN, free.id, META);
    expect(r).toMatchObject({ status: 'published', publishedAt: k.time.now.toISOString() });
    await k.admin.publish(ADMIN, prem.id, META);
    expect(k.storage.objects.has(`library/${free.id}/.public`)).toBe(true);
    expect(k.storage.objects.has(`library/${prem.id}/.public`)).toBe(false);
    const audits = k.repo.audits.length;
    await k.admin.publish(ADMIN, free.id, META);
    expect(k.repo.audits).toHaveLength(audits);
  });

  it('a failed marker write does not fail the publish (the reconcile heals it)', async () => {
    const k = createLibraryKit();
    const v = seedReady(k, 'f', { access: 'free' });
    k.storage.failNextPut = true;
    expect((await k.admin.publish(ADMIN, v.id, META)).status).toBe('published');
    expect(k.storage.objects.has(`library/${v.id}/.public`)).toBe(false);
    expect(await k.jobs.reconcile()).toMatchObject({ markersFixed: 1 });
    expect(k.storage.objects.has(`library/${v.id}/.public`)).toBe(true);
  });

  it('unpublish goes back to ready, clears published_at, removes the marker; only a published video can be unpublished', async () => {
    const k = createLibraryKit();
    const v = seedReady(k, 'u', { access: 'free' });
    await k.admin.publish(ADMIN, v.id, META);
    const r = await k.admin.unpublish(ADMIN, v.id, META);
    expect(r).toMatchObject({ status: 'ready', publishedAt: null });
    expect(k.storage.objects.has(`library/${v.id}/.public`)).toBe(false);
    const draft = k.repo.seedVideo({ slug: 'dd', status: 'draft' });
    expect((await code(k.admin.unpublish(ADMIN, draft.id, META)))?.code).toBe('INVALID_TRANSITION');
  });

  it('reconcile removes a stray marker of an unpublished or premium video', async () => {
    const k = createLibraryKit();
    const v = seedReady(k, 's');
    k.storage.upload(`library/${v.id}/.public`, 0, 'x');
    expect(await k.jobs.reconcile()).toMatchObject({ markersFixed: 1 });
    expect(k.storage.objects.has(`library/${v.id}/.public`)).toBe(false);
  });

  it('preview gives a 1 h signed URL for a ready video, any access; not for an unprocessed one', async () => {
    const k = createLibraryKit();
    const v = seedReady(k, 'pv', { access: 'premium' });
    const r = await k.admin.preview(v.id);
    expect(r.hlsUrl).toMatch(
      new RegExp(`^https://cdn.test/p/${v.id}/\\d+\\.[A-Za-z0-9_-]{43}/master.m3u8$`),
    );
    expect(new Date(r.expiresAt).getTime() - k.time.now.getTime()).toBe(3600_000);
    const draft = k.repo.seedVideo({ slug: 'dr', status: 'processing' });
    expect((await code(k.admin.preview(draft.id)))?.code).toBe('VIDEO_NOT_READY');
  });

  it('list shows every status with the latest transcode state and pages by slug', async () => {
    const k = createLibraryKit();
    for (const s of ['a', 'b', 'c']) k.repo.seedVideo({ slug: s });
    const p1 = await k.admin.list({ limit: 2 });
    expect(p1.items.map((i) => i.slug)).toEqual(['a', 'b']);
    const p2 = await k.admin.list({ limit: 2, cursor: p1.nextCursor! });
    expect(p2.items.map((i) => i.slug)).toEqual(['c']);
    expect(p2.nextCursor).toBeNull();
    expect((await k.admin.list({ limit: 10, status: 'published' })).items).toEqual([]);
  });
});

describe('reconcile: stuck transcodes', () => {
  it('fails a job running for 8 h+ together with its video', async () => {
    const k = createLibraryKit();
    const v = k.repo.seedVideo({
      slug: 'st',
      status: 'processing',
      sourceKey: 'library-src/q/source.mp4',
    });
    k.repo.jobs.set('j1', {
      id: 'j1',
      videoId: v.id,
      state: 'running',
      attempts: 1,
      lastError: null,
      sourceKey: 'k',
      requestedBy: null,
      queuedAt: k.time.now,
      startedAt: new Date(k.time.now.getTime() - 9 * 3600_000),
      finishedAt: null,
      createdAt: k.time.now,
    });
    expect(await k.jobs.reconcile()).toMatchObject({ failedStale: 1 });
    expect(k.repo.videos.get(v.id)).toMatchObject({ status: 'failed' });
    expect(k.repo.jobs.get('j1')!.state).toBe('failed');
  });

  it('leaves a recent queued job and a recent running job alone', async () => {
    const k = createLibraryKit();
    const v = k.repo.seedVideo({ slug: 'ok', status: 'processing' });
    k.repo.jobs.set('j2', {
      id: 'j2',
      videoId: v.id,
      state: 'running',
      attempts: 1,
      lastError: null,
      sourceKey: 'k',
      requestedBy: null,
      queuedAt: k.time.now,
      startedAt: new Date(k.time.now.getTime() - 3600_000),
      finishedAt: null,
      createdAt: k.time.now,
    });
    expect(await k.jobs.reconcile()).toEqual({ requeued: 0, failedStale: 0, markersFixed: 0 });
  });
});
