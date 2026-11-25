import { catalogCompact, catalogNorm } from '../text.js';
import { createCatalogKit, seedCatalog } from './kit.js';
import { fieldScore, similarity, trigrams } from './ranking.js';

describe('trigram model (pg_trgm)', () => {
  it('pads words and ignores punctuation', () => {
    expect([...trigrams('cat')].sort()).toEqual(['  c', ' ca', 'at ', 'cat'].sort());
    expect(similarity('satyanarayan', 'satyanarayan')).toBe(1);
    expect(similarity('', 'abc')).toBe(0);
  });

  it('typos stay similar, unrelated words do not', () => {
    expect(similarity('satyanarayan', 'satynarayan')).toBeGreaterThan(0.5);
    expect(similarity('satyanarayan', 'rudrabhishek')).toBeLessThan(0.1);
  });

  it('prefix and word-prefix queries outscore a mere similarity', () => {
    const prefix = fieldScore('satyanarayan katha', 'satya', 'satya');
    const unrelated = fieldScore('rudrabhishek', 'satya', 'satya');
    expect(prefix).toBeGreaterThan(0.8);
    expect(unrelated).toBeLessThan(0.25);
  });
});

describe('ranking through the in-memory repository', () => {
  const run = async (q: string, limit = 8) => {
    const { repo } = createCatalogKit();
    seedCatalog(repo);
    const hits = await repo.searchPublishedPujas({
      norm: catalogNorm(q),
      compact: catalogCompact(q),
      limit,
    });
    return hits.map((h) => ({ slug: h.puja.slug, alias: h.matchedAlias }));
  };

  it('finds by English prefix', async () => {
    expect((await run('satya'))[0]?.slug).toBe('satyanarayan-katha');
  });

  it('tolerates a typo', async () => {
    expect((await run('satynarayan'))[0]?.slug).toBe('satyanarayan-katha');
    expect((await run('rudrabishek'))[0]?.slug).toBe('rudrabhishek');
  });

  it('finds the same puja with or without spaces, hyphens and case', async () => {
    for (const q of ['Satya Narayan', 'satya-narayan', 'SATYANARAYAN', 'satyanarayan']) {
      expect((await run(q))[0]?.slug).toBe('satyanarayan-katha');
    }
  });

  it('finds by Devanagari name, prefix and alias', async () => {
    expect((await run('सत्यनारायण'))[0]?.slug).toBe('satyanarayan-katha');
    expect((await run('गृह'))[0]?.slug).toBe('griha-pravesh');
    expect((await run('गणपति'))[0]).toEqual({ slug: 'ganesh-puja', alias: 'गणपति पूजा' });
  });

  it('reports the alias that matched, not for a name match', async () => {
    expect((await run('housewarming'))[0]).toEqual({
      slug: 'griha-pravesh',
      alias: 'housewarming',
    });
    expect((await run('ganpati'))[0]).toEqual({ slug: 'ganesh-puja', alias: 'ganpati puja' });
    expect((await run('Rudrabhishek'))[0]).toEqual({ slug: 'rudrabhishek', alias: null });
  });

  it('never returns drafts, even by exact alias', async () => {
    expect(await run('secret')).toEqual([]);
    expect(await run('hidden alias')).toEqual([]);
  });

  it('returns nothing for gibberish and honours the limit', async () => {
    expect(await run('zzzzqqqq')).toEqual([]);
    expect((await run('puja', 2)).length).toBeLessThanOrEqual(2);
  });
});
