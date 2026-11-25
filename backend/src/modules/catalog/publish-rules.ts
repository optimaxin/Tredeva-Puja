import type { PujaView } from './repositories/records.js';

/**
 * What a puja still needs before it may be published (docs/PHASE4_CONTRACT.md, decision 3). The public
 * site must never show a puja without a Hindi and English name and description, a category, or a price.
 */
export function publishProblems(p: PujaView): string[] {
  const missing: string[] = [];
  const blank = (v: string | null) => v === null || v.trim() === '';
  if (blank(p.nameEn)) missing.push('nameEn');
  if (blank(p.nameHi)) missing.push('nameHi');
  if (blank(p.shortDescriptionEn)) missing.push('shortDescriptionEn');
  if (blank(p.shortDescriptionHi)) missing.push('shortDescriptionHi');
  if (p.categoryId === null) missing.push('category');
  if (!p.modes.some((m) => m.basePricePaise !== null)) missing.push('pricedMode');
  return missing;
}
