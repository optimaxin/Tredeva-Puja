import { describe, expect, it } from "vitest";
import { encodeQr, MAX_QR_BYTES, qrSvg, versionFor } from "./qr";

const payload = `TK1.ABCDEFGHJKMN.${"x".repeat(86)}`;

/** The 15 format bits read from the first copy next to the top-left finder. */
function readFormat(m: boolean[][]): number {
  let bits = 0;
  const get = (x: number, y: number, i: number) => {
    if (m[y]![x]) bits |= 1 << i;
  };
  for (let i = 0; i <= 5; i++) get(8, i, i);
  get(8, 7, 6);
  get(8, 8, 7);
  get(7, 8, 8);
  for (let i = 9; i < 15; i++) get(14 - i, 8, i);
  return bits;
}

describe("encodeQr", () => {
  it("picks the smallest version at level M", () => {
    expect(versionFor(1)).toBe(1);
    expect(versionFor(14)).toBe(1);
    expect(versionFor(15)).toBe(2);
    expect(versionFor(103)).toBe(6);
    expect(versionFor(MAX_QR_BYTES)).toBe(10);
    expect(versionFor(MAX_QR_BYTES + 1)).toBeNull();
  });

  it("makes a version 6 symbol (41 x 41) for a kit payload", () => {
    expect(payload.length).toBe(103);
    expect(encodeQr(payload)).toHaveLength(41);
  });

  it("draws the three finder patterns, the timing lines and the dark module", () => {
    const m = encodeQr(payload);
    const n = m.length;
    for (const [ox, oy] of [
      [0, 0],
      [n - 7, 0],
      [0, n - 7],
    ] as const) {
      for (let d = 0; d < 7; d++) {
        expect(m[oy]![ox + d]).toBe(true);
        expect(m[oy + 6]![ox + d]).toBe(true);
        expect(m[oy + d]![ox]).toBe(true);
        expect(m[oy + d]![ox + 6]).toBe(true);
      }
      expect(m[oy + 3]![ox + 3]).toBe(true);
      expect(m[oy + 1]![ox + 1]).toBe(false);
    }
    for (let i = 8; i < n - 8; i++) {
      expect(m[6]![i]).toBe(i % 2 === 0);
      expect(m[i]![6]).toBe(i % 2 === 0);
    }
    expect(m[n - 8]![8]).toBe(true);
  });

  it("writes a valid level M format word (BCH checked) and is deterministic", () => {
    const m = encodeQr(payload);
    const word = readFormat(m) ^ 0x5412;
    expect(word >> 13).toBe(0); // level M = 00
    let rem = (word >> 10) << 10;
    for (let i = 14; i >= 10; i--) if ((rem >> i) & 1) rem ^= 0x537 << (i - 10);
    expect(rem).toBe(0);
    expect(encodeQr(payload)).toEqual(m);
  });

  it("handles multi-byte text and refuses what does not fit", () => {
    expect(encodeQr("नमस्ते")).toHaveLength(25);
    expect(() => encodeQr("x".repeat(MAX_QR_BYTES + 1))).toThrow(RangeError);
  });
});

describe("qrSvg", () => {
  it("renders a standalone svg with a quiet zone", () => {
    const svg = qrSvg(payload, { scale: 4 });
    expect(svg.startsWith("<svg")).toBe(true);
    expect(svg).toContain('viewBox="0 0 49 49"');
    expect(svg).toContain("<path");
  });
});
