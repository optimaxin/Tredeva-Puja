import { MAX_MARKERS } from './constants.js';
import { lastMarkerMs, validateMarkers } from './marker-rules.js';
import { publishProblems } from './publish-rules.js';
import type { MarkerInput, VideoView } from './repositories/records.js';

const mantra = (startMs: number, endMs: number): MarkerInput => ({
  kind: 'mantra',
  startMs,
  endMs,
  textHi: 'ॐ',
  textEn: null,
  transliteration: null,
  titleHi: null,
  titleEn: null,
});
const step = (startMs: number, endMs: number | null = null): MarkerInput => ({
  kind: 'step',
  startMs,
  endMs,
  textHi: null,
  textEn: null,
  transliteration: null,
  titleHi: 'क',
  titleEn: 'k',
});

describe('validateMarkers', () => {
  it('accepts ordered, non-overlapping markers per kind (kinds may overlap each other)', () => {
    expect(
      validateMarkers([mantra(0, 5000), mantra(5000, 9000), step(0), step(4000, 8000)], 60),
    ).toEqual([]);
  });

  it('accepts an empty set and unknown duration', () => {
    expect(validateMarkers([], null)).toEqual([]);
    expect(validateMarkers([step(99_999_000)], null)).toEqual([]);
  });

  it('rejects overlapping mantras and names the later one', () => {
    const p = validateMarkers([mantra(0, 5000), mantra(4000, 9000)], 60);
    expect(p).toEqual([
      { path: 'markers.1.startMs', message: expect.stringContaining('overlaps') as string },
    ]);
  });

  it('is order independent (the input need not be sorted)', () => {
    expect(validateMarkers([mantra(5000, 9000), mantra(0, 5000)], 60)).toEqual([]);
    expect(validateMarkers([mantra(4000, 9000), mantra(0, 5000)], 60)).toHaveLength(1);
  });

  it('rejects two markers of one kind starting together, but not across kinds', () => {
    expect(validateMarkers([step(1000), step(1000)], 60)).toHaveLength(1);
    expect(validateMarkers([step(1000), mantra(1000, 2000)], 60)).toEqual([]);
  });

  it('a step without an end only conflicts through its start', () => {
    expect(validateMarkers([step(0), step(30_000)], 60)).toEqual([]);
  });

  it('rejects end <= start', () => {
    expect(validateMarkers([mantra(5000, 5000)], 60)).toHaveLength(1);
    expect(validateMarkers([step(5000, 100)], 60)).toHaveLength(1);
  });

  it('rejects markers beyond the duration (start at or after the end, end past it)', () => {
    expect(validateMarkers([step(60_000)], 60)).toHaveLength(1);
    expect(validateMarkers([step(59_999)], 60)).toEqual([]);
    expect(validateMarkers([mantra(50_000, 60_001)], 60)).toHaveLength(1);
    expect(validateMarkers([mantra(50_000, 60_000)], 60)).toEqual([]);
  });

  it('caps the count at 500', () => {
    const many = Array.from({ length: MAX_MARKERS + 1 }, (_, i) => step(i * 10));
    expect(validateMarkers(many, null)).toEqual([
      { path: 'markers', message: expect.stringContaining('500') as string },
    ]);
    expect(validateMarkers(many.slice(0, MAX_MARKERS), null)).toEqual([]);
  });

  it('lastMarkerMs is the max of starts and ends', () => {
    expect(lastMarkerMs([])).toBe(0);
    expect(
      lastMarkerMs([
        { startMs: 10, endMs: null },
        { startMs: 5, endMs: 99 },
      ]),
    ).toBe(99);
  });
});

describe('publishProblems', () => {
  const ok = {
    status: 'ready',
    titleEn: 'a',
    titleHi: 'ब',
    descriptionEn: 'a',
    descriptionHi: 'ब',
    posterKey: 'k',
    durationSeconds: 100,
  } as unknown as VideoView;

  it('is empty for a complete ready video', () => {
    expect(publishProblems(ok, { stepMarkerCount: 1, lastMarkerMs: 99_000 })).toEqual([]);
  });

  it('lists everything that is missing at once', () => {
    const bad = {
      ...ok,
      status: 'processing',
      titleEn: ' ',
      descriptionHi: null,
      posterKey: null,
    } as unknown as VideoView;
    expect(publishProblems(bad, { stepMarkerCount: 0, lastMarkerMs: 0 }).sort()).toEqual(
      ['descriptions', 'poster', 'ready', 'steps', 'titles'].sort(),
    );
  });

  it('flags a marker beyond the final duration', () => {
    expect(publishProblems(ok, { stepMarkerCount: 1, lastMarkerMs: 100_001 })).toEqual([
      'markersWithinDuration',
    ]);
  });
});
