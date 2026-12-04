import { verifyPlaybackToken } from './playback-token.js';
import {
  createLibraryKit,
  seedPublished,
  SECRET,
  userNamed,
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
const U1 = userNamed(1);
const U2 = userNamed(2);

describe('playback authorisation (decision 9)', () => {
  it('free video: the public CDN master URL for anyone, anonymous included, no token, no expiry', async () => {
    const k = createLibraryKit();
    const v = seedPublished(k, 'free', { access: 'free' });
    const anon = await k.viewer.playback('free', null);
    expect(anon).toEqual({
      hlsUrl: `https://cdn.test/v/${v.id}/master.m3u8`,
      expiresAt: null,
      access: 'free',
      startPositionMs: 0,
      provider: 'r2',
      stream: null,
    });
    expect((await k.viewer.playback('free', U1)).hlsUrl).toBe(anon.hlsUrl);
  });

  it('premium video: anonymous is 401, a member without the entitlement is 402 with the plans', async () => {
    const k = createLibraryKit();
    seedPublished(k, 'prem', { access: 'premium' });
    expect((await code(k.viewer.playback('prem', null)))?.code).toBe('UNAUTHENTICATED');
    const e = await code(k.viewer.playback('prem', U1));
    expect(e?.code).toBe('PREMIUM_REQUIRED');
    expect(e?.details).toEqual({
      plans: [
        { code: 'premium_monthly', period: 'monthly' },
        { code: 'premium_yearly', period: 'yearly' },
      ],
    });
  });

  it('premium video with the entitlement: a path-token URL valid for the TTL that verifies for THIS video only', async () => {
    const k = createLibraryKit();
    const v = seedPublished(k, 'prem', { access: 'premium' });
    const other = seedPublished(k, 'prem2', { access: 'premium' });
    k.entitlement.premium.add(U1.id);
    const r = await k.viewer.playback('prem', U1);
    const m = new RegExp(
      `^https://cdn\\.test/p/${v.id}/(\\d+\\.[A-Za-z0-9_-]{43})/master\\.m3u8$`,
    ).exec(r.hlsUrl);
    expect(m).not.toBeNull();
    const token = m![1]!;
    const nowSec = Math.floor(k.time.now.getTime() / 1000);
    expect(r.expiresAt).toBe(new Date((nowSec + 14_400) * 1000).toISOString());
    const verify = (videoId: string, at: number) =>
      verifyPlaybackToken({ secrets: [SECRET], videoId, token, nowSec: at });
    expect(verify(v.id, nowSec)).toBe('ok');
    expect(verify(v.id, nowSec + 14_399)).toBe('ok');
    expect(verify(v.id, nowSec + 14_400)).toBe('expired');
    expect(verify(other.id, nowSec)).toBe('bad_signature');
    expect(r).toMatchObject({ access: 'premium', startPositionMs: 0 });
  });

  it('honours LIBRARY_PLAYBACK_TTL_SECONDS', async () => {
    const k = createLibraryKit({ playbackTtlSeconds: 600 });
    seedPublished(k, 'prem', { access: 'premium' });
    k.entitlement.premium.add(U1.id);
    const r = await k.viewer.playback('prem', U1);
    expect(new Date(r.expiresAt!).getTime() - k.time.now.getTime()).toBe(600_000);
  });

  it('503 LIBRARY_NOT_CONFIGURED without the CDN origin / secret; 404 for a video that is not published', async () => {
    const k = createLibraryKit({ cdnBaseUrl: null, signingSecret: null });
    seedPublished(k, 'free');
    expect((await code(k.viewer.playback('free', null)))?.code).toBe('LIBRARY_NOT_CONFIGURED');
    const k2 = createLibraryKit();
    k2.repo.seedVideo({ slug: 'ready', status: 'ready' });
    expect((await code(k2.viewer.playback('ready', U1)))?.code).toBe('VIDEO_NOT_FOUND');
    expect((await code(k2.viewer.playback('missing', null)))?.code).toBe('VIDEO_NOT_FOUND');
  });

  it('returns the resume position for a signed-in viewer unless the video was completed', async () => {
    const k = createLibraryKit();
    seedPublished(k, 'free', { access: 'free' });
    await k.viewer.putProgress(U1, 'free', { positionMs: 120_000, durationMs: 600_000 });
    expect((await k.viewer.playback('free', U1)).startPositionMs).toBe(120_000);
    expect((await k.viewer.playback('free', U2)).startPositionMs).toBe(0);
    expect((await k.viewer.playback('free', null)).startPositionMs).toBe(0);
    await k.viewer.putProgress(U1, 'free', { positionMs: 590_000, durationMs: 600_000 });
    expect((await k.viewer.playback('free', U1)).startPositionMs).toBe(0);
  });
});

describe('progress (decision 14)', () => {
  const free = (k: LibraryKit) => seedPublished(k, 'v', { access: 'free', durationSeconds: 1000 });

  it('stores position and the server duration, and an unknown viewer reads zeros', async () => {
    const k = createLibraryKit();
    free(k);
    expect(await k.viewer.getProgress(U1, 'v')).toEqual({
      positionMs: 0,
      durationMs: 0,
      completed: false,
      updatedAt: null,
    });
    const r = await k.viewer.putProgress(U1, 'v', { positionMs: 30_000, durationMs: 1_000_000 });
    expect(r).toMatchObject({
      positionMs: 30_000,
      durationMs: 1_000_000,
      completed: false,
      updatedAt: k.time.now.toISOString(),
    });
    expect(await k.viewer.getProgress(U1, 'v')).toEqual(r);
  });

  it('completes at 95 % of the SERVER duration and never un-completes', async () => {
    const k = createLibraryKit();
    free(k);
    expect(
      (await k.viewer.putProgress(U1, 'v', { positionMs: 949_999, durationMs: 1_000_000 }))
        .completed,
    ).toBe(false);
    expect(
      (await k.viewer.putProgress(U1, 'v', { positionMs: 950_000, durationMs: 1_000_000 }))
        .completed,
    ).toBe(true);
    const back = await k.viewer.putProgress(U1, 'v', { positionMs: 1000, durationMs: 1_000_000 });
    expect(back).toMatchObject({ positionMs: 1000, completed: true });
  });

  it('a client cannot fake completion with a short duration, or push the position past the end', async () => {
    const k = createLibraryKit();
    free(k);
    const r = await k.viewer.putProgress(U1, 'v', { positionMs: 5000, durationMs: 5000 });
    expect(r).toMatchObject({ completed: false, durationMs: 1_000_000 });
    const past = await k.viewer.putProgress(U1, 'v', {
      positionMs: 9_000_000,
      durationMs: 9_000_000,
    });
    expect(past).toMatchObject({ positionMs: 1_000_000, completed: true });
  });

  it("is owner only: one user never sees or changes another user's progress", async () => {
    const k = createLibraryKit();
    free(k);
    await k.viewer.putProgress(U1, 'v', { positionMs: 100_000, durationMs: 1_000_000 });
    expect((await k.viewer.getProgress(U2, 'v')).positionMs).toBe(0);
    await k.viewer.putProgress(U2, 'v', { positionMs: 5_000, durationMs: 1_000_000 });
    expect((await k.viewer.getProgress(U1, 'v')).positionMs).toBe(100_000);
  });

  it('premium videos need the entitlement to STORE progress, and an unpublished slug is 404', async () => {
    const k = createLibraryKit();
    seedPublished(k, 'prem', { access: 'premium' });
    k.repo.seedVideo({ slug: 'ready', status: 'ready' });
    expect(
      (await code(k.viewer.putProgress(U1, 'prem', { positionMs: 1, durationMs: 2 })))?.code,
    ).toBe('PREMIUM_REQUIRED');
    expect(k.repo.progress.size).toBe(0);
    k.entitlement.premium.add(U1.id);
    await k.viewer.putProgress(U1, 'prem', { positionMs: 1000, durationMs: 600_000 });
    expect(k.repo.progress.size).toBe(1);
    expect(
      (await code(k.viewer.putProgress(U1, 'ready', { positionMs: 1, durationMs: 2 })))?.code,
    ).toBe('VIDEO_NOT_FOUND');
    expect((await code(k.viewer.getProgress(U1, 'nope')))?.code).toBe('VIDEO_NOT_FOUND');
  });

  it('continue-watching lists started, unfinished, published videos, newest first, only your own', async () => {
    const k = createLibraryKit();
    for (const s of ['a', 'b', 'c', 'd'])
      seedPublished(k, s, { access: 'free', durationSeconds: 1000 });
    k.repo.seedVideo({ slug: 'draft', status: 'draft' });
    const at = (ms: number) => (k.time.now = new Date(Date.UTC(2026, 10, 29, 10, 0, ms)));
    at(1);
    await k.viewer.putProgress(U1, 'a', { positionMs: 10_000, durationMs: 1_000_000 });
    at(2);
    await k.viewer.putProgress(U1, 'b', { positionMs: 20_000, durationMs: 1_000_000 });
    at(3);
    await k.viewer.putProgress(U1, 'c', { positionMs: 990_000, durationMs: 1_000_000 }); // completed
    at(4);
    await k.viewer.putProgress(U1, 'd', { positionMs: 0, durationMs: 1_000_000 }); // never started
    at(5);
    await k.viewer.putProgress(U2, 'a', { positionMs: 50_000, durationMs: 1_000_000 });
    const r = await k.viewer.continueWatching(U1);
    expect(r.items.map((i) => i.slug)).toEqual(['b', 'a']);
    expect(r.items[0]!.progress).toEqual({ positionMs: 20_000, completed: false });
    expect((await k.viewer.continueWatching(U2)).items.map((i) => i.slug)).toEqual(['a']);
  });
});

describe('bookmarks (decision 14)', () => {
  it('adds, lists by position, deletes; the label is trimmed and optional', async () => {
    const k = createLibraryKit();
    seedPublished(k, 'v', { access: 'free' });
    const a = await k.viewer.addBookmark(U1, 'v', { positionMs: 90_000, label: 'Aarti' });
    await k.viewer.addBookmark(U1, 'v', { positionMs: 10_000, label: null });
    expect(a).toMatchObject({ positionMs: 90_000, label: 'Aarti' });
    expect((await k.viewer.listBookmarks(U1, 'v')).items.map((b) => b.positionMs)).toEqual([
      10_000, 90_000,
    ]);
    await k.viewer.deleteBookmark(U1, 'v', a.id);
    expect((await k.viewer.listBookmarks(U1, 'v')).items).toHaveLength(1);
  });

  it("is owner only: another user's bookmark is a 404 to delete and invisible in lists", async () => {
    const k = createLibraryKit();
    seedPublished(k, 'v', { access: 'free' });
    const mine = await k.viewer.addBookmark(U1, 'v', { positionMs: 5, label: null });
    expect((await code(k.viewer.deleteBookmark(U2, 'v', mine.id)))?.code).toBe(
      'BOOKMARK_NOT_FOUND',
    );
    expect((await k.viewer.listBookmarks(U2, 'v')).items).toEqual([]);
    expect((await k.viewer.myBookmarks(U2)).items).toEqual([]);
    expect(k.repo.bookmarks.size).toBe(1);
    // wrong slug for the right id is also a 404
    seedPublished(k, 'w', { access: 'free' });
    expect((await code(k.viewer.deleteBookmark(U1, 'w', mine.id)))?.code).toBe(
      'BOOKMARK_NOT_FOUND',
    );
  });

  it('caps a user at 100 bookmarks overall with 409 BOOKMARK_LIMIT', async () => {
    const k = createLibraryKit();
    seedPublished(k, 'v', { access: 'free' });
    seedPublished(k, 'w', { access: 'free' });
    for (let i = 0; i < 100; i++)
      await k.viewer.addBookmark(U1, i % 2 ? 'v' : 'w', { positionMs: i, label: null });
    expect((await code(k.viewer.addBookmark(U1, 'v', { positionMs: 1, label: null })))?.code).toBe(
      'BOOKMARK_LIMIT',
    );
    await k.viewer.addBookmark(U2, 'v', { positionMs: 1, label: null });
    expect(k.repo.bookmarks.size).toBe(101);
  });

  it('premium videos need the entitlement to add a bookmark', async () => {
    const k = createLibraryKit();
    seedPublished(k, 'prem', { access: 'premium' });
    expect(
      (await code(k.viewer.addBookmark(U1, 'prem', { positionMs: 1, label: null })))?.code,
    ).toBe('PREMIUM_REQUIRED');
    k.entitlement.premium.add(U1.id);
    await k.viewer.addBookmark(U1, 'prem', { positionMs: 1, label: null });
  });

  it('my bookmarks joins the published video card, newest first, and hides unpublished videos', async () => {
    const k = createLibraryKit();
    seedPublished(k, 'v', { access: 'free' });
    const hidden = seedPublished(k, 'h', { access: 'free' });
    await k.viewer.addBookmark(U1, 'v', { positionMs: 1, label: 'first' });
    k.time.now = new Date(k.time.now.getTime() + 1000);
    await k.viewer.addBookmark(U1, 'h', { positionMs: 2, label: 'second' });
    k.repo.videos.set(hidden.id, { ...hidden, status: 'ready', publishedAt: null });
    const r = await k.viewer.myBookmarks(U1);
    expect(r.items.map((i) => [i.video.slug, i.bookmark.label])).toEqual([['v', 'first']]);
  });
});
