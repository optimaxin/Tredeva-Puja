import { describe, expect, it } from "vitest";
import { MAX_MARKERS } from "./types";
import {
  blankDraft,
  draftsToInput,
  toDrafts,
  validateDrafts,
  type MarkerDraft,
} from "./markers-editor";
import {
  formatBytes,
  uploadWithProgress,
  validateSource,
  UploadError,
  type XhrLike,
} from "./upload";

const step = (start: string, end = "", over: Partial<MarkerDraft> = {}): MarkerDraft => ({
  ...blankDraft("step", start),
  end,
  titleHi: "चरण",
  titleEn: "Step",
  ...over,
});
const mantra = (
  start: string,
  end: string,
  over: Partial<MarkerDraft> = {},
): MarkerDraft => ({
  ...blankDraft("mantra", start),
  end,
  textHi: "ॐ",
  ...over,
});
const codes = (v: ReturnType<typeof validateDrafts>) =>
  v.problems.map((p) => p.code).sort();

describe("validateDrafts", () => {
  it("accepts a clean set", () => {
    const v = validateDrafts(
      [
        step("0:00"),
        step("1:00", "2:00"),
        mantra("0:10", "0:20"),
        mantra("0:20", "0:30"),
      ],
      600_000,
    );
    expect(v.ok).toBe(true);
    expect(v.problems).toEqual([]);
  });

  it("flags overlapping mantras, both rows, and touching ones are fine", () => {
    const a = mantra("0:10", "0:25");
    const b = mantra("0:20", "0:30");
    const v = validateDrafts([a, b], null);
    expect(v.problems.map((p) => p.key).sort()).toEqual([a.key, b.key].sort());
    expect(codes(v)).toEqual(["overlap", "overlap"]);
    expect(
      validateDrafts([mantra("0:10", "0:20"), mantra("0:20", "0:30")], null).ok,
    ).toBe(true);
  });

  it("does not compare steps with mantras", () => {
    expect(validateDrafts([step("0:10", "0:50"), mantra("0:20", "0:30")], null).ok).toBe(
      true,
    );
  });

  it("two markers of a kind starting together overlap, even without ends", () => {
    expect(codes(validateDrafts([step("1:00"), step("1:00")], null))).toEqual([
      "overlap",
      "overlap",
    ]);
  });

  it("a step without an end never overlaps the next one", () => {
    expect(validateDrafts([step("0:00"), step("0:30")], null).ok).toBe(true);
  });

  it("checks times: invalid, end before start, mantra end required", () => {
    expect(codes(validateDrafts([step("abc")], null))).toEqual(["start-invalid"]);
    expect(codes(validateDrafts([step("1:00", "0:30")], null))).toEqual([
      "end-before-start",
    ]);
    expect(codes(validateDrafts([step("0:10", "x")], null))).toEqual(["end-invalid"]);
    expect(codes(validateDrafts([mantra("0:10", "")], null))).toEqual(["end-required"]);
  });

  it("keeps the start inside the duration", () => {
    expect(codes(validateDrafts([step("2:00")], 60_000))).toEqual(["beyond-duration"]);
    expect(validateDrafts([step("1:00")], 60_000).ok).toBe(true);
    expect(validateDrafts([step("99:00")], null).ok).toBe(true);
  });

  it("requires text for mantras and both titles for steps", () => {
    expect(
      codes(validateDrafts([mantra("0:01", "0:02", { textHi: " " })], null)),
    ).toEqual(["text-required"]);
    expect(codes(validateDrafts([step("0:01", "", { titleEn: "" })], null))).toEqual([
      "title-required",
    ]);
  });

  it("limits the total to 500", () => {
    const many = Array.from({ length: MAX_MARKERS + 1 }, (_, i) => step(`${i}:00`));
    expect(validateDrafts(many, null).tooMany).toBe(true);
    expect(validateDrafts(many.slice(0, MAX_MARKERS), null).tooMany).toBe(false);
  });
});

describe("draftsToInput", () => {
  it("builds the PUT body, steps first then mantras, each sorted by start", () => {
    const body = draftsToInput([
      mantra("0:20", "0:30", { textEn: " Hello ", transliteration: "om" }),
      step("1:00", "", { titleEn: " B " }),
      step("0:00"),
      mantra("0:10", "0:15"),
    ]);
    expect(body.map((m) => [m.kind, m.startMs])).toEqual([
      ["step", 0],
      ["step", 60_000],
      ["mantra", 10_000],
      ["mantra", 20_000],
    ]);
    expect(body[1]).toEqual({
      kind: "step",
      startMs: 60_000,
      titleHi: "चरण",
      titleEn: "B",
    });
    expect(body[3]).toEqual({
      kind: "mantra",
      startMs: 20_000,
      endMs: 30_000,
      textHi: "ॐ",
      textEn: "Hello",
      transliteration: "om",
    });
  });
  it("round-trips the public marker shape", () => {
    const drafts = toDrafts({
      steps: [{ id: "s", startMs: 5000, titleEn: "A", titleHi: "क" }],
      mantras: [
        { id: "m", startMs: 6000, endMs: 9000, textHi: "ॐ", transliteration: "om" },
      ],
    });
    expect(validateDrafts(drafts, 60_000).ok).toBe(true);
    expect(draftsToInput(drafts)).toEqual([
      { kind: "step", startMs: 5000, titleHi: "क", titleEn: "A" },
      { kind: "mantra", startMs: 6000, endMs: 9000, textHi: "ॐ", transliteration: "om" },
    ]);
  });
});

describe("upload helpers", () => {
  it("validates the source file", () => {
    expect(validateSource({ type: "video/mp4", size: 10 }, 100)).toBeNull();
    expect(validateSource({ type: "video/x-matroska", size: 10 }, 100)).toBe("type");
    expect(validateSource({ type: "video/webm", size: 0 }, 100)).toBe("empty");
    expect(validateSource({ type: "video/quicktime", size: 101 }, 100)).toBe("too-large");
  });
  it("formats sizes", () => {
    expect(formatBytes(1.5 * 1024 ** 3)).toBe("1.5 GB");
    expect(formatBytes(230 * 1024 ** 2)).toBe("230 MB");
    expect(formatBytes(10)).toBe("1 KB");
  });

  function fakeXhr(status: number) {
    const x: XhrLike & {
      headers: Record<string, string>;
      sent?: Blob;
      method?: string;
      url?: string;
    } = {
      headers: {},
      status,
      upload: { onprogress: null },
      onload: null,
      onerror: null,
      onabort: null,
      open(m, u) {
        x.method = m;
        x.url = u;
      },
      setRequestHeader(k, v) {
        x.headers[k] = v;
      },
      send(b) {
        x.sent = b;
      },
      abort() {
        x.onabort?.();
      },
    };
    return x;
  }

  it("PUTs with the pinned content type and reports progress", async () => {
    const xhr = fakeXhr(200);
    const seen: number[] = [];
    const file = new Blob(["abc"], { type: "video/mp4" });
    const h = uploadWithProgress({
      url: "https://r2/put",
      file,
      headers: { "x-amz-meta": "1" },
      onProgress: (f) => seen.push(f),
      createXhr: () => xhr,
    });
    xhr.upload.onprogress?.({ loaded: 1, total: 4, lengthComputable: true });
    xhr.upload.onprogress?.({ loaded: 4, total: 4, lengthComputable: true });
    xhr.onload?.();
    await h.done;
    expect(xhr.method).toBe("PUT");
    expect(xhr.headers).toEqual({ "Content-Type": "video/mp4", "x-amz-meta": "1" });
    expect(seen).toEqual([0.25, 1, 1]);
  });
  it("rejects with the status on a failed PUT, and on network errors or abort", async () => {
    const bad = fakeXhr(403);
    const h = uploadWithProgress({
      url: "u",
      file: new Blob(["a"], { type: "video/mp4" }),
      createXhr: () => bad,
    });
    bad.onload?.();
    await expect(h.done).rejects.toMatchObject({ status: 403 });
    const net = fakeXhr(0);
    const h2 = uploadWithProgress({
      url: "u",
      file: new Blob(["a"], { type: "video/mp4" }),
      createXhr: () => net,
    });
    net.onerror?.();
    await expect(h2.done).rejects.toBeInstanceOf(UploadError);
    const ab = fakeXhr(0);
    const h3 = uploadWithProgress({
      url: "u",
      file: new Blob(["a"], { type: "video/mp4" }),
      createXhr: () => ab,
    });
    h3.abort();
    await expect(h3.done).rejects.toMatchObject({ status: 0 });
  });
});
