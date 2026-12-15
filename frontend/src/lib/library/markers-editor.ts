/**
 * Markers editor model (decision 10): rows typed as text, validated like the server will
 * (non-overlapping per kind where an end is given, start inside the duration, at most 500
 * markers), then turned into the PUT body. Pure.
 */
import { parseClock, formatClock } from "./player/format";
import {
  MAX_MARKERS,
  type AdminMarkerInput,
  type MantraMarker,
  type StepMarker,
} from "./types";

export type MarkerKind = "step" | "mantra";

export interface MarkerDraft {
  /** Stable React key (not sent). */
  key: string;
  kind: MarkerKind;
  start: string;
  end: string;
  // step
  titleHi: string;
  titleEn: string;
  // mantra
  textHi: string;
  textEn: string;
  transliteration: string;
}

let counter = 0;
export const newMarkerKey = () => `m${++counter}`;

export function blankDraft(kind: MarkerKind, start = ""): MarkerDraft {
  return {
    key: newMarkerKey(),
    kind,
    start,
    end: "",
    titleHi: "",
    titleEn: "",
    textHi: "",
    textEn: "",
    transliteration: "",
  };
}

export function toDrafts(markers: {
  steps: readonly StepMarker[];
  mantras: readonly MantraMarker[];
}): MarkerDraft[] {
  const steps = markers.steps.map<MarkerDraft>((s) => ({
    ...blankDraft("step", formatClock(s.startMs)),
    end: s.endMs !== undefined ? formatClock(s.endMs) : "",
    titleHi: s.titleHi,
    titleEn: s.titleEn,
  }));
  const mantras = markers.mantras.map<MarkerDraft>((m) => ({
    ...blankDraft("mantra", formatClock(m.startMs)),
    end: formatClock(m.endMs),
    textHi: m.textHi,
    textEn: m.textEn ?? "",
    transliteration: m.transliteration ?? "",
  }));
  return [...steps, ...mantras];
}

export type ProblemCode =
  | "start-invalid"
  | "end-invalid"
  | "end-required"
  | "end-before-start"
  | "beyond-duration"
  | "overlap"
  | "text-required"
  | "title-required";

export interface Problem {
  key: string;
  code: ProblemCode;
}

export interface Validation {
  problems: Problem[];
  /** Set when the total exceeds the limit (not a row problem). */
  tooMany: boolean;
  ok: boolean;
}

interface Parsed {
  draft: MarkerDraft;
  startMs: number | null;
  endMs: number | null;
}

const parse = (d: MarkerDraft): Parsed => ({
  draft: d,
  startMs: parseClock(d.start),
  endMs: d.end.trim() ? parseClock(d.end) : null,
});

/**
 * Validates the whole set. `durationMs` is the video's duration (null while unknown: the start
 * bound is then skipped, the server checks it). Mantras need an end (the public type has one).
 */
export function validateDrafts(
  drafts: readonly MarkerDraft[],
  durationMs: number | null,
): Validation {
  const problems: Problem[] = [];
  const add = (key: string, code: ProblemCode) => problems.push({ key, code });
  const parsed = drafts.map(parse);

  for (const p of parsed) {
    const { draft: d, startMs, endMs } = p;
    if (startMs === null) add(d.key, "start-invalid");
    else if (durationMs !== null && startMs > durationMs) add(d.key, "beyond-duration");
    if (d.end.trim() && endMs === null) add(d.key, "end-invalid");
    if (d.kind === "mantra") {
      if (!d.end.trim()) add(d.key, "end-required");
      if (!d.textHi.trim()) add(d.key, "text-required");
    } else if (!d.titleHi.trim() || !d.titleEn.trim()) add(d.key, "title-required");
    if (startMs !== null && endMs !== null && endMs <= startMs)
      add(d.key, "end-before-start");
    else if (endMs !== null && durationMs !== null && endMs > durationMs + 1000)
      add(d.key, "beyond-duration");
  }

  // Overlap per kind: sorted by start, an item with an end must finish before the next one starts.
  for (const kind of ["step", "mantra"] as const) {
    const rows = parsed
      .filter((p) => p.draft.kind === kind && p.startMs !== null)
      .sort((a, b) => a.startMs! - b.startMs!);
    for (let i = 0; i < rows.length - 1; i++) {
      const a = rows[i]!;
      const b = rows[i + 1]!;
      const clash = a.startMs === b.startMs || (a.endMs !== null && a.endMs > b.startMs!);
      if (clash) {
        add(a.draft.key, "overlap");
        add(b.draft.key, "overlap");
      }
    }
  }

  const unique = problems.filter(
    (p, i) => problems.findIndex((q) => q.key === p.key && q.code === p.code) === i,
  );
  const tooMany = drafts.length > MAX_MARKERS;
  return { problems: unique, tooMany, ok: unique.length === 0 && !tooMany };
}

/** The PUT body: valid drafts only (call after `validateDrafts` says ok), sorted by kind then start. */
export function draftsToInput(drafts: readonly MarkerDraft[]): AdminMarkerInput[] {
  const out: AdminMarkerInput[] = [];
  for (const p of drafts.map(parse)) {
    const d = p.draft;
    if (p.startMs === null) continue;
    if (d.kind === "step") {
      out.push({
        kind: "step",
        startMs: p.startMs,
        ...(p.endMs !== null ? { endMs: p.endMs } : {}),
        titleHi: d.titleHi.trim(),
        titleEn: d.titleEn.trim(),
      });
    } else if (p.endMs !== null) {
      out.push({
        kind: "mantra",
        startMs: p.startMs,
        endMs: p.endMs,
        textHi: d.textHi.trim(),
        ...(d.textEn.trim() ? { textEn: d.textEn.trim() } : {}),
        ...(d.transliteration.trim()
          ? { transliteration: d.transliteration.trim() }
          : {}),
      });
    }
  }
  return out.sort((a, b) =>
    a.kind === b.kind ? a.startMs - b.startMs : a.kind === "step" ? -1 : 1,
  );
}
