import {
  aliasesBodySchema,
  createFestivalSchema,
  createPujaSchema,
  createTaxonomySchema,
  modesBodySchema,
  pujaListQuerySchema,
  searchQuerySchema,
  slugSchema,
  updateFestivalSchema,
  updatePujaSchema,
  updateTaxonomySchema,
} from './schemas.js';

const ok = (s: { safeParse: (v: unknown) => { success: boolean } }, v: unknown) =>
  s.safeParse(v).success;

describe('catalog schemas', () => {
  it('slugs are lower-case words joined by single hyphens', () => {
    for (const s of ['satyanarayan-katha', 'a', 'puja-108', 'x1'])
      expect(ok(slugSchema, s)).toBe(true);
    for (const s of [
      '',
      'Upper',
      'two--hyphens',
      '-lead',
      'trail-',
      'with space',
      'सत्य',
      'a'.repeat(81),
    ]) {
      expect(ok(slugSchema, s)).toBe(false);
    }
  });

  it('createPuja defaults the optional fields and rejects unknown keys', () => {
    const parsed = createPujaSchema.parse({ slug: 'x', nameEn: ' X ', nameHi: 'एक' });
    expect(parsed).toMatchObject({
      nameEn: 'X',
      categoryId: null,
      deityId: null,
      shortDescriptionEn: null,
      benefitsEn: [],
      faqs: [],
      attributes: {},
      position: 0,
    });
    expect(ok(createPujaSchema, { slug: 'x', nameEn: 'X', nameHi: 'X', status: 'published' })).toBe(
      false,
    );
    expect(ok(createPujaSchema, { slug: 'x', nameEn: 'X' })).toBe(false);
  });

  it('empty descriptions become null', () => {
    expect(
      createPujaSchema.parse({ slug: 'x', nameEn: 'X', nameHi: 'X', shortDescriptionEn: '  ' })
        .shortDescriptionEn,
    ).toBeNull();
  });

  it('updates must change something and may not set status or image', () => {
    expect(ok(updatePujaSchema, {})).toBe(false);
    expect(ok(updatePujaSchema, { position: 3 })).toBe(true);
    expect(ok(updatePujaSchema, { status: 'published' })).toBe(false);
    expect(ok(updatePujaSchema, { imageKey: 'x' })).toBe(false);
    expect(ok(updateTaxonomySchema, {})).toBe(false);
    expect(ok(updateTaxonomySchema, { active: true })).toBe(true);
  });

  it('taxonomy create defaults position and descriptions', () => {
    expect(createTaxonomySchema.parse({ slug: 'a', nameEn: 'A', nameHi: 'अ' })).toMatchObject({
      position: 0,
      descriptionEn: null,
    });
  });

  it('modes: at most one per mode, bounded duration and price', () => {
    const m = (mode: string, d = 60, p: number | null = 1000) => ({
      mode,
      durationMinutes: d,
      basePricePaise: p,
    });
    expect(ok(modesBodySchema, { modes: [m('offline'), m('online')] })).toBe(true);
    expect(ok(modesBodySchema, { modes: [] })).toBe(true);
    expect(ok(modesBodySchema, { modes: [m('offline'), m('offline')] })).toBe(false);
    expect(ok(modesBodySchema, { modes: [m('temple')] })).toBe(false);
    expect(ok(modesBodySchema, { modes: [m('offline', 14)] })).toBe(false);
    expect(ok(modesBodySchema, { modes: [m('offline', 1441)] })).toBe(false);
    expect(ok(modesBodySchema, { modes: [m('offline', 60, -1)] })).toBe(false);
    expect(ok(modesBodySchema, { modes: [m('offline', 60, 10_000_001)] })).toBe(false);
    expect(ok(modesBodySchema, { modes: [m('offline', 60, 1.5)] })).toBe(false);
    expect(ok(modesBodySchema, { modes: [m('offline', 60, null)] })).toBe(true);
  });

  it('aliases: up to 30 non-empty strings of at most 80 characters', () => {
    expect(ok(aliasesBodySchema, { aliases: ['a b', 'सत्यनारायण'] })).toBe(true);
    expect(ok(aliasesBodySchema, { aliases: [''] })).toBe(false);
    expect(ok(aliasesBodySchema, { aliases: ['x'.repeat(81)] })).toBe(false);
    expect(ok(aliasesBodySchema, { aliases: Array.from({ length: 31 }, (_, i) => `a${i}`) })).toBe(
      false,
    );
  });

  it('festival dates must be ordered, puja ids unique', () => {
    const base = {
      slug: 'f',
      nameEn: 'F',
      nameHi: 'फ',
      startsOn: '2026-11-08',
      endsOn: '2026-11-12',
    };
    expect(ok(createFestivalSchema, base)).toBe(true);
    expect(ok(createFestivalSchema, { ...base, endsOn: '2026-11-01' })).toBe(false);
    expect(ok(createFestivalSchema, { ...base, startsOn: '8 Nov 2026' })).toBe(false);
    const id = '11111111-1111-4111-8111-111111111111';
    expect(ok(createFestivalSchema, { ...base, pujaIds: [id, id] })).toBe(false);
    expect(ok(updateFestivalSchema, { endsOn: '2026-11-01' })).toBe(true); // merged check is in the service
    expect(ok(updateFestivalSchema, { startsOn: '2026-11-13', endsOn: '2026-11-12' })).toBe(false);
  });

  it('public queries coerce numbers and cap the limits', () => {
    expect(pujaListQuerySchema.parse({}).limit).toBe(24);
    expect(pujaListQuerySchema.parse({ limit: '5', mode: 'online' })).toMatchObject({
      limit: 5,
      mode: 'online',
    });
    expect(ok(pujaListQuerySchema, { limit: '101' })).toBe(false);
    expect(ok(pujaListQuerySchema, { sort: 'x' })).toBe(false);
    expect(searchQuerySchema.parse({ q: 'satya' }).limit).toBe(8);
    expect(ok(searchQuerySchema, { q: '' })).toBe(false);
    expect(ok(searchQuerySchema, { q: 'x'.repeat(81) })).toBe(false);
    expect(ok(searchQuerySchema, { q: 'a', limit: '21' })).toBe(false);
  });
});
