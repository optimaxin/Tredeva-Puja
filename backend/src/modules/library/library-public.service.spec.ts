import { createLibraryKit, seedPublished } from './testing/kit.js';

const q = (over: Record<string, unknown> = {}) => ({ limit: 24, ...over }) as never;

describe('public library', () => {
  it('lists only published videos, newest first, as cards with a poster URL and no playable URL', async () => {
    const k = createLibraryKit();
    const shiva = k.repo.seedDeity('shiva', 'Shiva', 'शिव');
    const t0 = k.time.now.getTime();
    seedPublished(k, 'old', { publishedAt: new Date(t0 - 2000), deityId: shiva.id });
    seedPublished(k, 'new', { publishedAt: new Date(t0) });
    k.repo.seedVideo({ slug: 'draft-one', status: 'draft' });
    k.repo.seedVideo({ slug: 'ready-one', status: 'ready' });
    k.repo.seedVideo({ slug: 'failed-one', status: 'failed' });
    const r = await k.pub.list(q());
    expect(r.items.map((i) => i.slug)).toEqual(['new', 'old']);
    expect(r.items[1]).toMatchObject({
      deity: { slug: 'shiva', nameEn: 'Shiva', nameHi: 'शिव' },
      difficulty: 'beginner',
      access: 'free',
      durationSeconds: 600,
    });
    expect(r.items[1]!.posterUrl).toMatch(
      /^https:\/\/cdn\.test\/v\/[0-9a-f-]{36}\/poster-abcd1234\.jpg$/,
    );
    const text = JSON.stringify(r);
    expect(text).not.toContain('.m3u8');
    expect(text).not.toContain('library-src');
    expect(text).not.toContain('sourceKey');
    expect(r.items[0]).not.toHaveProperty('progress');
  });

  it('posterUrl is null when the CDN is not configured', async () => {
    const k = createLibraryKit({ cdnBaseUrl: null, signingSecret: null });
    seedPublished(k, 'x');
    expect((await k.pub.list(q())).items[0]!.posterUrl).toBeNull();
  });

  it('filters by deity, puja, festival, difficulty, access and text (English and Hindi)', async () => {
    const k = createLibraryKit();
    const shiva = k.repo.seedDeity('shiva');
    const diwali = k.repo.seedFestival('diwali');
    const rudra = k.repo.seedPujaType('rudrabhishek');
    seedPublished(k, 'a', {
      deityId: shiva.id,
      pujaTypeId: rudra.id,
      difficulty: 'advanced',
      access: 'premium',
      titleEn: 'Rudrabhishek at home',
      titleHi: 'रुद्राभिषेक विधि',
    });
    seedPublished(k, 'b', { festivalId: diwali.id, titleEn: 'Lakshmi Puja', titleHi: 'लक्ष्मी पूजा' });
    const slugs = async (o: Record<string, unknown>) =>
      (await k.pub.list(q(o))).items.map((i) => i.slug);
    expect(await slugs({ deity: 'shiva' })).toEqual(['a']);
    expect(await slugs({ puja: 'rudrabhishek' })).toEqual(['a']);
    expect(await slugs({ festival: 'diwali' })).toEqual(['b']);
    expect(await slugs({ difficulty: 'advanced' })).toEqual(['a']);
    expect(await slugs({ access: 'free' })).toEqual(['b']);
    expect(await slugs({ q: 'RUDRA' })).toEqual(['a']);
    expect(await slugs({ q: 'लक्ष्मी' })).toEqual(['b']);
    expect(await slugs({ q: 'nothing' })).toEqual([]);
    expect(await slugs({ deity: 'unknown' })).toEqual([]);
  });

  it('pages with an opaque cursor without skipping or repeating, even with equal timestamps', async () => {
    const k = createLibraryKit();
    const same = new Date(k.time.now);
    for (let i = 0; i < 5; i++) seedPublished(k, `v${i}`, { publishedAt: same });
    const seen: string[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 5; page++) {
      const r = await k.pub.list(q({ limit: 2, cursor }));
      seen.push(...r.items.map((i) => i.slug));
      if (!r.nextCursor) break;
      cursor = r.nextCursor;
    }
    expect([...seen].sort()).toEqual(['v0', 'v1', 'v2', 'v3', 'v4']);
    expect(new Set(seen).size).toBe(5);
  });

  it('refuses a malformed cursor with 400 INVALID_CURSOR', async () => {
    const k = createLibraryKit();
    await expect(k.pub.list(q({ cursor: 'not-a-cursor!' }))).rejects.toMatchObject({
      response: { code: 'INVALID_CURSOR' },
    });
    const bad = Buffer.from(JSON.stringify({ p: 'nope', id: 'x' })).toString('base64url');
    await expect(k.pub.list(q({ cursor: bad }))).rejects.toMatchObject({
      response: { code: 'INVALID_CURSOR' },
    });
  });

  it('detail returns metadata and markers split by kind (optional fields only when present), never a URL for the video', async () => {
    const k = createLibraryKit();
    const v = seedPublished(k, 'detail', { descriptionEn: 'En text', descriptionHi: 'हिं' });
    k.repo.seedMarkers(v.id, [
      {
        kind: 'mantra',
        startMs: 5000,
        endMs: 9000,
        textHi: 'ॐ नमः',
        textEn: 'Om',
        transliteration: null,
        titleHi: null,
        titleEn: null,
      },
      {
        kind: 'step',
        startMs: 0,
        endMs: null,
        textHi: null,
        textEn: null,
        transliteration: null,
        titleHi: 'संकल्प',
        titleEn: 'Sankalp',
      },
      {
        kind: 'step',
        startMs: 4000,
        endMs: 12000,
        textHi: null,
        textEn: null,
        transliteration: null,
        titleHi: 'पूजन',
        titleEn: 'Puja',
      },
    ]);
    const d = await k.pub.detail('detail');
    expect(d).toMatchObject({ slug: 'detail', descriptionEn: 'En text', descriptionHi: 'हिं' });
    expect(d.publishedAt).toBe(k.time.now.toISOString());
    expect(d.markers.steps.map((s) => [s.startMs, s.endMs, s.titleEn])).toEqual([
      [0, undefined, 'Sankalp'],
      [4000, 12000, 'Puja'],
    ]);
    expect(d.markers.steps[0]).not.toHaveProperty('endMs');
    expect(d.markers.mantras).toEqual([
      expect.objectContaining({ startMs: 5000, endMs: 9000, textHi: 'ॐ नमः', textEn: 'Om' }),
    ]);
    expect(d.markers.mantras[0]).not.toHaveProperty('transliteration');
    expect(JSON.stringify(d)).not.toMatch(/m3u8|\/p\/|library-src/);
  });

  it('detail and related are 404 VIDEO_NOT_FOUND for a draft, a ready video and an unknown slug', async () => {
    const k = createLibraryKit();
    k.repo.seedVideo({ slug: 'dr', status: 'draft' });
    k.repo.seedVideo({ slug: 'rd', status: 'ready' });
    for (const slug of ['dr', 'rd', 'nope']) {
      await expect(k.pub.detail(slug)).rejects.toMatchObject({
        response: { code: 'VIDEO_NOT_FOUND' },
      });
      await expect(k.pub.related(slug)).rejects.toMatchObject({
        response: { code: 'VIDEO_NOT_FOUND' },
      });
    }
  });

  it('related ranks same puja type, then same deity, then newest, and excludes the video itself', async () => {
    const k = createLibraryKit();
    const t0 = k.time.now.getTime();
    const shiva = k.repo.seedDeity('shiva');
    const puja = k.repo.seedPujaType('rudrabhishek');
    const self = seedPublished(k, 'self', {
      pujaTypeId: puja.id,
      deityId: shiva.id,
      publishedAt: new Date(t0 - 9000),
    });
    seedPublished(k, 'newest', { publishedAt: new Date(t0) });
    seedPublished(k, 'deity-match', { deityId: shiva.id, publishedAt: new Date(t0 - 5000) });
    seedPublished(k, 'puja-match', { pujaTypeId: puja.id, publishedAt: new Date(t0 - 8000) });
    k.repo.seedVideo({ slug: 'hidden', status: 'draft', pujaTypeId: puja.id });
    const r = await k.pub.related('self');
    expect(r.items.map((i) => i.slug)).toEqual(['puja-match', 'deity-match', 'newest']);
    expect(r.items.some((i) => i.slug === self.slug)).toBe(false);
  });

  it('upsell: bookLive only when the puja type has a published online mode; samagri only with a kit', async () => {
    const k = createLibraryKit();
    const online = k.repo.seedPujaType('satyanarayan', { onlinePublished: true });
    const offlineOnly = k.repo.seedPujaType('griha', { onlinePublished: false });
    const kit = k.repo.seedPujaType('ganesh', {
      onlinePublished: true,
      samagriKitId: '99999999-9999-4999-8999-999999999999',
    });
    seedPublished(k, 'a', { pujaTypeId: online.id });
    seedPublished(k, 'b', { pujaTypeId: offlineOnly.id });
    seedPublished(k, 'c', { pujaTypeId: kit.id });
    seedPublished(k, 'd');
    expect((await k.pub.related('a')).upsell).toEqual({
      bookLive: { pujaTypeSlug: 'satyanarayan' },
    });
    expect((await k.pub.related('b')).upsell).toEqual({});
    expect((await k.pub.related('c')).upsell).toEqual({
      bookLive: { pujaTypeSlug: 'ganesh' },
      samagri: { pujaTypeSlug: 'ganesh' },
    });
    expect((await k.pub.related('d')).upsell).toEqual({});
  });
});
