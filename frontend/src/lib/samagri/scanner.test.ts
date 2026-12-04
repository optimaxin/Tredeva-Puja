import { describe, expect, it } from "vitest";
import { canScanWithCamera, getBarcodeDetector } from "./scanner";

describe("scanner support", () => {
  it("needs both BarcodeDetector and getUserMedia", () => {
    const detector = class {};
    const media = { mediaDevices: { getUserMedia: () => undefined } };
    expect(canScanWithCamera({ BarcodeDetector: detector }, media)).toBe(true);
    expect(canScanWithCamera({}, media)).toBe(false);
    expect(canScanWithCamera({ BarcodeDetector: detector }, {})).toBe(false);
    expect(canScanWithCamera({ BarcodeDetector: detector }, undefined)).toBe(false);
  });
  it("finds the constructor on a scope", () => {
    expect(getBarcodeDetector({})).toBeNull();
    const ctor = function () {};
    expect(getBarcodeDetector({ BarcodeDetector: ctor })).toBe(ctor);
  });
});
