import { createCatalogKit, seedCatalog } from './testing/kit.js';

const setup = () => {
  const kit = createCatalogKit();
  const data = seedCatalog(kit.repo);
  return { ...kit, ...data };
};

describe('CatalogPublicService', () => {
  it('lists categories and deities with published counts only', async () => {
    const { pub } = setup();
    const cats = await pub.categories();
    expect(cats.items.map((c) => [c.slug, c.pujaCount])).toEqual(
      [
        ['griha', 1],
        ['katha-vrat', 3], // the draft does not count
      ].sort(),
    );
    const deities = await pub.deities();
    expect(deities.items.find((d) => d.slug === 'vishnu')?.pujaCount).toBe(1);
  });

  it('hides inactive categories', async () => {
    const { pub, repo, grih } = setup();
    repo.categories.get(grih.id)!.active = false;
    expect((await pub.categories()).items.map((c) => c.slug)).toEqual(['katha-vrat']);
  });

  it('lists only published pujas, in position order, with from-price and refs', async () => {
    const { pub } = setup();
    const { items, nextCursor } = await pub.list({ limit: 24 });
    expect(items.map((p) => p.slug)).toEqual([
      'satyanarayan-katha',
      'griha-pravesh',
      'rudrabhishek',
      'ganesh-puja',
    ]);
    expect(nextCursor).toBeNull();
    const griha = items.find((p) => p.slug === 'griha-pravesh')!;
    expect(griha.fromPricePaise).toBe(300_000);
    expect(griha.modes.map((m) => m.mode)).toEqual(['offline', 'online']);
    expect(griha.category).toEqual({
      slug: 'griha',
      nameEn: 'Home & Property',
      nameHi: 'गृह और संपत्ति',
    });
    expect(items.find((p) => p.slug === 'ganesh-puja')!.fromPricePaise).toBeNull();
    expect(JSON.stringify(items)).not.toContain('secret-draft');
  });

  it('filters by category, deity and mode', async () => {
    const { pub } = setup();
    expect((await pub.list({ limit: 24, category: 'griha' })).items.map((p) => p.slug)).toEqual([
      'griha-pravesh',
    ]);
    expect((await pub.list({ limit: 24, deity: 'shiva' })).items.map((p) => p.slug)).toEqual([
      'rudrabhishek',
    ]);
    expect((await pub.list({ limit: 24, mode: 'online' })).items.map((p) => p.slug)).toEqual([
      'griha-pravesh',
      'ganesh-puja',
    ]);
    expect((await pub.list({ limit: 24, category: 'nope' })).items).toEqual([]);
  });

  it('paginates with an opaque keyset cursor and no gaps or repeats', async () => {
    const { pub } = setup();
    const first = await pub.list({ limit: 3 });
    expect(first.items).toHaveLength(3);
    expect(first.nextCursor).toMatch(/^[A-Za-z0-9_-]+$/);
    const second = await pub.list({ limit: 3, cursor: first.nextCursor! });
    expect(second.items.map((p) => p.slug)).toEqual(['ganesh-puja']);
    expect(second.nextCursor).toBeNull();
  });

  it('rejects a malformed cursor with 400 INVALID_CURSOR', async () => {
    const { pub } = setup();
    await expect(pub.list({ limit: 3, cursor: 'garbage!!' })).rejects.toMatchObject({
      response: { code: 'INVALID_CURSOR' },
    });
    const wrongShape = Buffer.from(JSON.stringify({ x: 1 })).toString('base64url');
    await expect(pub.list({ limit: 3, cursor: wrongShape })).rejects.toMatchObject({
      response: { code: 'INVALID_CURSOR' },
    });
  });

  it('search answers [] for fewer than 2 characters and for punctuation only', async () => {
    const { pub } = setup();
    expect((await pub.search({ q: 's', limit: 8 })).items).toEqual([]);
    expect((await pub.search({ q: ' - ', limit: 8 })).items).toEqual([]);
  });

  it('search finds Hindi, typos and transliterations and returns matchedAlias', async () => {
    const { pub } = setup();
    const byDevanagari = await pub.search({ q: 'सत्यनारायण', limit: 8 });
    expect(byDevanagari.items[0]).toMatchObject({ slug: 'satyanarayan-katha' });
    const typo = await pub.search({ q: 'satynarayan', limit: 8 });
    expect(typo.items[0]).toMatchObject({ slug: 'satyanarayan-katha' });
    const alias = await pub.search({ q: 'housewarming', limit: 8 });
    expect(alias.items[0]).toMatchObject({ slug: 'griha-pravesh', matchedAlias: 'housewarming' });
  });

  it('lists published slugs for the sitemap', async () => {
    const { pub } = setup();
    const { items } = await pub.slugs();
    expect(items.map((i) => i.slug)).toEqual([
      'satyanarayan-katha',
      'griha-pravesh',
      'rudrabhishek',
      'ganesh-puja',
    ]);
    expect(items[0]!.updatedAt).toMatch(/Z$/);
  });

  describe('detail', () => {
    it('returns the full puja with related pujas of the same category', async () => {
      const { pub } = setup();
      const d = await pub.detail('satyanarayan-katha');
      if ('redirectTo' in d) throw new Error('unexpected redirect');
      expect(d.aliases).toContain('सत्यनारायण');
      expect(d.related.map((r) => r.slug)).toEqual(['rudrabhishek', 'ganesh-puja']);
      expect(d.publishedAt).toMatch(/Z$/);
    });

    it('falls back to the same deity when the category has no other puja', async () => {
      const { pub, repo, vishnu } = setup();
      repo.seedPuja(
        { slug: 'vishnu-sahasranam', nameEn: 'Vishnu Sahasranam', deityId: vishnu.id, position: 9 },
        {},
      );
      const d = await pub.detail('vishnu-sahasranam');
      if ('redirectTo' in d) throw new Error('unexpected redirect');
      expect(d.related.map((r) => r.slug)).toEqual(['satyanarayan-katha']);
    });

    it('404s drafts and unknown slugs', async () => {
      const { pub } = setup();
      await expect(pub.detail('secret-draft')).rejects.toMatchObject({
        response: { code: 'PUJA_NOT_FOUND' },
      });
      await expect(pub.detail('nope')).rejects.toMatchObject({
        response: { code: 'PUJA_NOT_FOUND' },
      });
    });

    it('answers redirectTo for a retired slug, but not when the puja is no longer published', async () => {
      const { pub, repo, satya } = setup();
      repo.slugHistory.set('satya-narayan-puja', satya.id);
      expect(await pub.detail('satya-narayan-puja')).toEqual({ redirectTo: 'satyanarayan-katha' });
      repo.pujas.get(satya.id)!.status = 'archived';
      await expect(pub.detail('satya-narayan-puja')).rejects.toMatchObject({
        response: { code: 'PUJA_NOT_FOUND' },
      });
    });
  });

  describe('festivals', () => {
    const add = (
      repo: ReturnType<typeof setup>['repo'],
      slug: string,
      startsOn: string,
      endsOn: string,
      published = true,
      pujaIds: string[] = [],
    ) =>
      repo.festivals.set(slug, {
        id: crypto.randomUUID(),
        slug,
        nameEn: slug,
        nameHi: slug,
        descriptionEn: null,
        descriptionHi: null,
        startsOn,
        endsOn,
        imageKey: null,
        published,
        pujaIds,
      });

    it('orders upcoming first, then past newest first, and hides unpublished', async () => {
      const { pub, repo } = setup();
      add(repo, 'old-a', '2026-01-01', '2026-01-02');
      add(repo, 'old-b', '2026-03-01', '2026-03-02');
      add(repo, 'diwali', '2026-11-08', '2026-11-12');
      add(repo, 'holi', '2027-03-03', '2027-03-04');
      add(repo, 'hidden', '2026-12-01', '2026-12-02', false);
      const { items } = await pub.festivals('2026-11-10');
      expect(items.map((f) => f.slug)).toEqual(['diwali', 'holi', 'old-b', 'old-a']);
    });

    it('returns a festival with its published pujas in order, skipping unpublished ones', async () => {
      const { pub, repo, satya, ganesh, draft } = setup();
      add(repo, 'diwali', '2026-11-08', '2026-11-12', true, [ganesh.id, draft.id, satya.id]);
      const f = await pub.festival('diwali');
      expect(f.pujas.map((p) => p.slug)).toEqual(['ganesh-puja', 'satyanarayan-katha']);
      await expect(pub.festival('holi')).rejects.toMatchObject({
        response: { code: 'FESTIVAL_NOT_FOUND' },
      });
    });
  });

  it('turns image keys into public URLs', async () => {
    const { pub, repo, satya } = setup();
    repo.pujas.get(satya.id)!.imageKey = 'catalog/pujas/x/abcd1234.jpg';
    const d = await pub.detail('satyanarayan-katha');
    if ('redirectTo' in d) throw new Error('unexpected redirect');
    expect(d.imageUrl).toBe('https://img.test/catalog/pujas/x/abcd1234.jpg');
  });
});
