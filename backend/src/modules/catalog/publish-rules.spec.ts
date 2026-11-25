import { publishProblems } from './publish-rules.js';
import { createCatalogKit, seedCatalog } from './testing/kit.js';

describe('publishProblems', () => {
  it('is empty for a complete puja', () => {
    const { repo } = createCatalogKit();
    const { satya } = seedCatalog(repo);
    expect(publishProblems(satya)).toEqual([]);
  });

  it('lists everything that is missing', () => {
    const { repo } = createCatalogKit();
    const p = repo.seedPuja(
      {
        slug: 'bare',
        nameEn: 'Bare',
        nameHi: ' ',
        status: 'draft',
        shortDescriptionEn: null,
        shortDescriptionHi: '',
      },
      { modes: [{ mode: 'offline', durationMinutes: 60, basePricePaise: null }] },
    );
    expect(publishProblems(p)).toEqual([
      'nameHi',
      'shortDescriptionEn',
      'shortDescriptionHi',
      'category',
      'pricedMode',
    ]);
  });

  it('accepts a price of zero (a free puja is still priced)', () => {
    const { repo } = createCatalogKit();
    const { vrat } = seedCatalog(repo);
    const p = repo.seedPuja(
      { slug: 'free', nameEn: 'Free', categoryId: vrat.id, status: 'draft' },
      { modes: [{ mode: 'online', durationMinutes: 30, basePricePaise: 0 }] },
    );
    expect(publishProblems(p)).toEqual([]);
  });
});
