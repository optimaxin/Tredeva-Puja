import { ADMIN, createCatalogKit, JPEG, META, PNG, seedCatalog, WEBP } from './testing/kit.js';

const setup = () => {
  const kit = createCatalogKit();
  const data = seedCatalog(kit.repo);
  return { ...kit, ...data };
};
const base = { slug: 'new-puja', nameEn: 'New Puja', nameHi: 'नई पूजा' };
const create = (admin: ReturnType<typeof setup>['admin'], over = {}) =>
  admin.createPuja(
    ADMIN,
    {
      ...base,
      categoryId: null,
      deityId: null,
      shortDescriptionEn: null,
      shortDescriptionHi: null,
      descriptionEn: null,
      descriptionHi: null,
      benefitsEn: [],
      benefitsHi: [],
      faqs: [],
      samagriKitId: null,
      attributes: {},
      position: 0,
      ...over,
    },
    META,
  );

describe('CatalogAdminService: pujas', () => {
  it('creates a draft and writes an audit row without raw names', async () => {
    const { admin, repo } = setup();
    const p = await create(admin);
    expect(p).toMatchObject({
      slug: 'new-puja',
      status: 'draft',
      modes: [],
      aliases: [],
      publishedAt: null,
    });
    const row = repo.audits.at(-1)!;
    expect(row).toMatchObject({
      action: 'catalog.puja.create',
      targetType: 'puja',
      targetId: p.id,
      actorId: ADMIN.id,
      requestId: 'req-1',
      ip: '203.0.113.9',
      before: null,
    });
    expect(row.after).toMatchObject({ slug: 'new-puja', status: 'draft', titleEn: 'New Puja' });
  });

  it('rejects a taken slug, a slug that is in the history, and an unknown category', async () => {
    const { admin, repo, satya } = setup();
    await expect(create(admin, { slug: 'satyanarayan-katha' })).rejects.toMatchObject({
      response: { code: 'SLUG_TAKEN' },
    });
    repo.slugHistory.set('old-slug', satya.id);
    await expect(create(admin, { slug: 'old-slug' })).rejects.toMatchObject({
      response: { code: 'SLUG_TAKEN' },
    });
    await expect(
      create(admin, { categoryId: '11111111-1111-4111-8111-111111111111' }),
    ).rejects.toMatchObject({ status: 400, response: { code: 'BAD_REFERENCE' } });
  });

  it('refuses to publish an incomplete puja and lists what is missing', async () => {
    const { admin, repo } = setup();
    const p = await create(admin);
    await expect(admin.publish(ADMIN, p.id, META)).rejects.toMatchObject({
      status: 409,
      response: {
        code: 'PUBLISH_REQUIREMENTS_UNMET',
        details: {
          missing: ['shortDescriptionEn', 'shortDescriptionHi', 'category', 'pricedMode'],
        },
      },
    });
    expect(repo.pujas.get(p.id)!.status).toBe('draft');
    expect(repo.audits.filter((a) => a.action === 'catalog.puja.publish')).toHaveLength(0);
  });

  it('publishes once complete, keeps the first publishedAt, and is idempotent', async () => {
    const { admin, repo, vrat } = setup();
    const p = await create(admin, {
      categoryId: vrat.id,
      shortDescriptionEn: 'Short',
      shortDescriptionHi: 'छोटा',
    });
    await admin.setModes(
      ADMIN,
      p.id,
      { modes: [{ mode: 'offline', durationMinutes: 60, basePricePaise: 250_000 }] },
      META,
    );
    const live = await admin.publish(ADMIN, p.id, META);
    expect(live.status).toBe('published');
    const firstAt = live.publishedAt;
    expect(firstAt).toMatch(/Z$/);
    const audits = repo.audits.length;
    expect((await admin.publish(ADMIN, p.id, META)).publishedAt).toBe(firstAt);
    expect(repo.audits).toHaveLength(audits); // no-op writes no audit row
    await admin.unpublish(ADMIN, p.id, META);
    expect((await admin.publish(ADMIN, p.id, META)).publishedAt).toBe(firstAt);
  });

  it('unpublish and archive follow the allowed transitions', async () => {
    const { admin, satya, draft } = setup();
    expect((await admin.unpublish(ADMIN, satya.id, META)).status).toBe('draft');
    expect((await admin.archive(ADMIN, satya.id, META)).status).toBe('archived');
    await expect(admin.unpublish(ADMIN, draft.id, META)).resolves.toMatchObject({
      status: 'draft',
    });
    await expect(admin.archive(ADMIN, draft.id, META)).resolves.toMatchObject({
      status: 'archived',
    });
    await expect(admin.unpublish(ADMIN, satya.id, META)).rejects.toMatchObject({
      status: 409,
      response: { code: 'INVALID_TRANSITION' },
    });
    await expect(
      admin.publish(ADMIN, '22222222-2222-4222-8222-222222222222', META),
    ).rejects.toMatchObject({ response: { code: 'PUJA_NOT_FOUND' } });
  });

  it('a published puja cannot lose its last priced mode', async () => {
    const { admin, satya } = setup();
    await expect(
      admin.setModes(
        ADMIN,
        satya.id,
        { modes: [{ mode: 'online', durationMinutes: 45, basePricePaise: null }] },
        META,
      ),
    ).rejects.toMatchObject({
      response: { code: 'PUBLISH_REQUIREMENTS_UNMET', details: { missing: ['pricedMode'] } },
    });
    const ok = await admin.setModes(
      ADMIN,
      satya.id,
      {
        modes: [
          { mode: 'online', durationMinutes: 45, basePricePaise: null },
          { mode: 'offline', durationMinutes: 90, basePricePaise: 0 },
        ],
      },
      META,
    );
    expect(ok.modes.map((m) => m.mode)).toEqual(['offline', 'online']);
  });

  describe('slug changes', () => {
    it('keep the old slug of a PUBLISHED puja as a redirect', async () => {
      const { admin, pub, satya } = setup();
      await admin.updatePuja(ADMIN, satya.id, { slug: 'satyanarayan-puja' }, META);
      expect(await pub.detail('satyanarayan-katha')).toEqual({ redirectTo: 'satyanarayan-puja' });
      const d = await pub.detail('satyanarayan-puja');
      expect('redirectTo' in d).toBe(false);
    });

    it('chains: a second rename redirects both old slugs to the latest', async () => {
      const { admin, pub, satya } = setup();
      await admin.updatePuja(ADMIN, satya.id, { slug: 'second' }, META);
      await admin.updatePuja(ADMIN, satya.id, { slug: 'third' }, META);
      expect(await pub.detail('satyanarayan-katha')).toEqual({ redirectTo: 'third' });
      expect(await pub.detail('second')).toEqual({ redirectTo: 'third' });
    });

    it('do not create history for a draft', async () => {
      const { admin, repo, draft } = setup();
      await admin.updatePuja(ADMIN, draft.id, { slug: 'renamed-draft' }, META);
      expect(repo.slugHistory.size).toBe(0);
    });

    it("cannot take another puja's slug or its retired slug; can go back to its own", async () => {
      const { admin, repo, satya, griha } = setup();
      await expect(
        admin.updatePuja(ADMIN, satya.id, { slug: 'griha-pravesh' }, META),
      ).rejects.toMatchObject({ response: { code: 'SLUG_TAKEN' } });
      await admin.updatePuja(ADMIN, satya.id, { slug: 'renamed' }, META);
      await expect(
        admin.updatePuja(ADMIN, griha.id, { slug: 'satyanarayan-katha' }, META),
      ).rejects.toMatchObject({ response: { code: 'SLUG_TAKEN' } });
      await admin.updatePuja(ADMIN, satya.id, { slug: 'satyanarayan-katha' }, META);
      expect(repo.slugHistory.has('satyanarayan-katha')).toBe(false);
      expect(repo.slugHistory.get('renamed')).toBe(satya.id);
    });
  });

  it('update records which fields changed and 404s an unknown id', async () => {
    const { admin, repo, satya } = setup();
    await admin.updatePuja(
      ADMIN,
      satya.id,
      { nameEn: 'Sri Satyanarayan Katha', position: 7 },
      META,
    );
    expect(repo.audits.at(-1)!.after).toMatchObject({ changed: ['nameEn', 'position'] });
    await expect(
      admin.updatePuja(ADMIN, '33333333-3333-4333-8333-333333333333', { position: 1 }, META),
    ).rejects.toMatchObject({ response: { code: 'PUJA_NOT_FOUND' } });
  });

  describe('aliases', () => {
    it('cleans, drops blanks and de-duplicates by normalised form', async () => {
      const { admin, satya } = setup();
      const p = await admin.setAliases(
        ADMIN,
        satya.id,
        {
          aliases: [
            ' Satya Narayan ',
            'satya-narayan',
            'SATYA NARAYAN',
            'सत्यनारायण',
            '--',
            'सत्यनारायण ',
          ],
        },
        META,
      );
      expect(p.aliases).toEqual(['Satya Narayan', 'सत्यनारायण']);
    });

    it('replaces the whole list and makes the puja searchable by the new alias', async () => {
      const { admin, pub, satya } = setup();
      await admin.setAliases(ADMIN, satya.id, { aliases: ['sri vishnu katha'] }, META);
      expect((await pub.search({ q: 'vishnu katha', limit: 5 })).items[0]).toMatchObject({
        slug: 'satyanarayan-katha',
        matchedAlias: 'sri vishnu katha',
      });
      expect((await pub.search({ q: 'सत्यनारायण', limit: 5 })).items[0]?.matchedAlias ?? null).toBe(
        null,
      ); // matches the Hindi NAME now, not an alias
    });
  });

  it('writes nothing when the audit row cannot be written', async () => {
    const { admin, repo, satya } = setup();
    repo.auditFault = new Error('audit down');
    await expect(admin.setAliases(ADMIN, satya.id, { aliases: ['x y'] }, META)).rejects.toThrow(
      'audit down',
    );
    repo.auditFault = null;
    expect(repo.aliases.get(satya.id)).toContain('satya narayan');
  });

  it('lists with filters and a slug cursor', async () => {
    const { admin } = setup();
    const all = await admin.listPujas({ limit: 50 });
    expect(all.items).toHaveLength(5);
    expect(all.items.find((i) => i.slug === 'ganesh-puja')!.priced).toBe(false);
    expect(
      (await admin.listPujas({ limit: 50, status: 'draft' })).items.map((i) => i.slug),
    ).toEqual(['secret-draft']);
    expect((await admin.listPujas({ limit: 50, q: 'गृह' })).items.map((i) => i.slug)).toEqual([
      'griha-pravesh',
    ]);
    const p1 = await admin.listPujas({ limit: 2 });
    const p2 = await admin.listPujas({ limit: 2, cursor: p1.nextCursor! });
    expect([...p1.items, ...p2.items].map((i) => i.slug)).toEqual(
      all.items.slice(0, 4).map((i) => i.slug),
    );
  });
});

describe('CatalogAdminService: categories and deities', () => {
  it('creates, edits and soft-deletes an unused category', async () => {
    const { admin, pub } = setup();
    const c = await admin.createTaxonomy(
      'categories',
      ADMIN,
      {
        slug: 'yagya',
        nameEn: 'Yagya',
        nameHi: 'यज्ञ',
        descriptionEn: null,
        descriptionHi: null,
        position: 9,
      },
      META,
    );
    expect(c).toMatchObject({ slug: 'yagya', active: true, pujaCount: 0 });
    await admin.updateTaxonomy('categories', ADMIN, c.id, { nameEn: 'Yagya & Havan' }, META);
    await admin.deleteTaxonomy('categories', ADMIN, c.id, META);
    expect((await pub.categories()).items.map((x) => x.slug)).not.toContain('yagya');
    const adminList = await admin.listTaxonomy('categories');
    expect(adminList.items.find((x) => x.slug === 'yagya')).toMatchObject({ active: false });
    // bring it back
    expect(
      (await admin.updateTaxonomy('categories', ADMIN, c.id, { active: true }, META)).active,
    ).toBe(true);
  });

  it('refuses to delete a category or deity that pujas still use (any status)', async () => {
    const { admin, vrat, shiva, repo, rudra } = setup();
    await expect(admin.deleteTaxonomy('categories', ADMIN, vrat.id, META)).rejects.toMatchObject({
      status: 409,
      response: { code: 'IN_USE' },
    });
    repo.pujas.get(rudra.id)!.status = 'archived';
    await expect(admin.deleteTaxonomy('deities', ADMIN, shiva.id, META)).rejects.toMatchObject({
      response: { code: 'IN_USE' },
    });
  });

  it('409s a duplicate slug and 404s the wrong kind of id', async () => {
    const { admin, vrat, vishnu } = setup();
    await expect(
      admin.createTaxonomy(
        'deities',
        ADMIN,
        {
          slug: 'vishnu',
          nameEn: 'X',
          nameHi: 'X',
          descriptionEn: null,
          descriptionHi: null,
          position: 0,
        },
        META,
      ),
    ).rejects.toMatchObject({ response: { code: 'SLUG_TAKEN' } });
    await expect(
      admin.updateTaxonomy('deities', ADMIN, vrat.id, { nameEn: 'Y' }, META),
    ).rejects.toMatchObject({ response: { code: 'DEITY_NOT_FOUND' } });
    await expect(
      admin.updateTaxonomy('categories', ADMIN, vishnu.id, { nameEn: 'Y' }, META),
    ).rejects.toMatchObject({ response: { code: 'CATEGORY_NOT_FOUND' } });
  });
});

describe('CatalogAdminService: festivals', () => {
  const input = (over = {}) => ({
    slug: 'diwali',
    nameEn: 'Diwali',
    nameHi: 'दीपावली',
    descriptionEn: null,
    descriptionHi: null,
    startsOn: '2026-11-08',
    endsOn: '2026-11-12',
    published: false,
    pujaIds: [] as string[],
    ...over,
  });

  it('creates with ordered pujas, updates the links, deletes', async () => {
    const { admin, pub, satya, ganesh } = setup();
    const f = await admin.createFestival(ADMIN, input({ pujaIds: [ganesh.id, satya.id] }), META);
    expect(f.pujaIds).toEqual([ganesh.id, satya.id]);
    await expect(pub.festival('diwali')).rejects.toMatchObject({ status: 404 }); // not published
    await admin.updateFestival(ADMIN, f.id, { published: true, pujaIds: [satya.id] }, META);
    expect((await pub.festival('diwali')).pujas.map((p) => p.slug)).toEqual(['satyanarayan-katha']);
    await admin.deleteFestival(ADMIN, f.id, META);
    await expect(admin.deleteFestival(ADMIN, f.id, META)).rejects.toMatchObject({
      response: { code: 'FESTIVAL_NOT_FOUND' },
    });
  });

  it('rejects an unknown puja, a taken slug, and dates that end before they start', async () => {
    const { admin } = setup();
    await expect(
      admin.createFestival(
        ADMIN,
        input({ pujaIds: ['44444444-4444-4444-8444-444444444444'] }),
        META,
      ),
    ).rejects.toMatchObject({ response: { code: 'BAD_REFERENCE' } });
    const f = await admin.createFestival(ADMIN, input(), META);
    await expect(admin.createFestival(ADMIN, input(), META)).rejects.toMatchObject({
      response: { code: 'SLUG_TAKEN' },
    });
    await expect(
      admin.updateFestival(ADMIN, f.id, { endsOn: '2026-11-01' }, META),
    ).rejects.toMatchObject({ status: 400, response: { code: 'VALIDATION_ERROR' } });
  });
});

describe('CatalogAdminService: images', () => {
  it('stores a content-addressed object, points the record at it, and removes the old one', async () => {
    const { admin, storage, repo, satya } = setup();
    const first = await admin.setImage('pujas', ADMIN, satya.id, JPEG, 'image/jpeg', META);
    expect(first.imageKey).toMatch(new RegExp(`^catalog/pujas/${satya.id}/[0-9a-f]{8}\\.jpg$`));
    expect(first.imageUrl).toBe(`https://img.test/${first.imageKey}`);
    expect(storage.objects.get(first.imageKey)).toMatchObject({ mimeType: 'image/jpeg' });
    expect(repo.pujas.get(satya.id)!.imageKey).toBe(first.imageKey);
    const second = await admin.setImage('pujas', ADMIN, satya.id, PNG, 'image/png', META);
    expect(second.imageKey).toMatch(/\.png$/);
    expect([...storage.objects.keys()]).toEqual([second.imageKey]);
    expect(repo.audits.at(-1)).toMatchObject({ action: 'catalog.puja.image' });
  });

  it('works for categories, deities and festivals', async () => {
    const { admin, vrat, vishnu } = setup();
    const f = await admin.createFestival(
      ADMIN,
      {
        slug: 'holi',
        nameEn: 'Holi',
        nameHi: 'होली',
        descriptionEn: null,
        descriptionHi: null,
        startsOn: '2027-03-03',
        endsOn: '2027-03-04',
        published: false,
        pujaIds: [],
      },
      META,
    );
    expect(
      (await admin.setImage('categories', ADMIN, vrat.id, WEBP, 'image/webp', META)).imageKey,
    ).toMatch(/^catalog\/categories\//);
    expect(
      (await admin.setImage('deities', ADMIN, vishnu.id, PNG, 'image/png', META)).imageKey,
    ).toMatch(/^catalog\/deities\//);
    expect(
      (await admin.setImage('festivals', ADMIN, f.id, JPEG, 'image/jpeg', META)).imageKey,
    ).toMatch(/^catalog\/festivals\//);
  });

  it('checks type and size before touching storage', async () => {
    const { admin, storage, satya } = setup();
    const pdf = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(16)]);
    const cases: [unknown, string, string][] = [
      [{}, 'image/png', 'UNSUPPORTED_FILE_TYPE'], // not a Buffer (the raw parser skipped it)
      [Buffer.from('not an image at all'), 'image/png', 'UNSUPPORTED_FILE_TYPE'],
      [pdf, 'application/pdf', 'UNSUPPORTED_FILE_TYPE'],
      [JPEG, 'image/png', 'UNSUPPORTED_FILE_TYPE'], // declared type must match the bytes
      [Buffer.concat([JPEG, Buffer.alloc(2 * 1024 * 1024)]), 'image/jpeg', 'FILE_TOO_LARGE'],
    ];
    for (const [body, type, code] of cases) {
      await expect(
        admin.setImage('pujas', ADMIN, satya.id, body, type, META),
      ).rejects.toMatchObject({
        response: { code },
      });
    }
    expect(storage.objects.size).toBe(0);
  });

  it('accepts a charset suffix on the content type', async () => {
    const { admin, satya } = setup();
    await expect(
      admin.setImage('pujas', ADMIN, satya.id, JPEG, 'image/jpeg; charset=binary', META),
    ).resolves.toMatchObject({ imageKey: expect.stringMatching(/\.jpg$/) });
  });

  it('404s an unknown record without uploading, and cleans up when the DB update fails', async () => {
    const { admin, storage, repo, satya } = setup();
    await expect(
      admin.setImage(
        'pujas',
        ADMIN,
        '55555555-5555-4555-8555-555555555555',
        JPEG,
        'image/jpeg',
        META,
      ),
    ).rejects.toMatchObject({ response: { code: 'PUJA_NOT_FOUND' } });
    expect(storage.objects.size).toBe(0);
    repo.auditFault = new Error('audit down');
    await expect(
      admin.setImage('pujas', ADMIN, satya.id, JPEG, 'image/jpeg', META),
    ).rejects.toThrow('audit down');
    expect(storage.objects.size).toBe(0);
    expect(repo.pujas.get(satya.id)!.imageKey).toBeNull();
  });

  it('propagates a storage outage and leaves the record alone', async () => {
    const { admin, storage, repo, satya } = setup();
    storage.failNext = true;
    await expect(
      admin.setImage('pujas', ADMIN, satya.id, JPEG, 'image/jpeg', META),
    ).rejects.toMatchObject({ response: { code: 'STORAGE_UNAVAILABLE' } });
    expect(repo.pujas.get(satya.id)!.imageKey).toBeNull();
  });
});
