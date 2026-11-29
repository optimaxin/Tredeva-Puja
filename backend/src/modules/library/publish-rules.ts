import type { PublishFacts } from './repositories/library.repository.js';
import type { VideoView } from './repositories/records.js';

/**
 * What a video still needs before it may be published (docs/PHASE8_CONTRACT.md, decision 10). Keys (shared with the admin UI):
 * `ready` (processed), `titles` and `descriptions` (both languages), `steps` (at least one step marker), `poster`, and
 * `markersWithinDuration` (every marker inside the final duration).
 */
export function publishProblems(v: VideoView, facts: PublishFacts): string[] {
  const missing: string[] = [];
  const blank = (s: string | null) => s === null || s.trim() === '';
  if (v.status !== 'ready') missing.push('ready');
  if (blank(v.titleEn) || blank(v.titleHi)) missing.push('titles');
  if (blank(v.descriptionEn) || blank(v.descriptionHi)) missing.push('descriptions');
  if (facts.stepMarkerCount < 1) missing.push('steps');
  if (v.posterKey === null) missing.push('poster');
  if (v.durationSeconds !== null && facts.lastMarkerMs > v.durationSeconds * 1000) {
    missing.push('markersWithinDuration');
  }
  return missing;
}
