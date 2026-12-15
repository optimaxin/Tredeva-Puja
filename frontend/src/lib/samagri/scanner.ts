/**
 * The browser's `BarcodeDetector` (Shape Detection API) is not in TypeScript's DOM lib and is not
 * in every browser (Safari, Firefox desktop): the kit scan always keeps a manual entry fallback.
 */
export interface DetectedBarcode {
  rawValue: string;
}
export interface BarcodeDetectorLike {
  detect(source: CanvasImageSource): Promise<DetectedBarcode[]>;
}
export interface BarcodeDetectorCtor {
  new (options?: { formats?: string[] }): BarcodeDetectorLike;
  getSupportedFormats?: () => Promise<string[]>;
}

export function getBarcodeDetector(
  scope: object = globalThis,
): BarcodeDetectorCtor | null {
  const ctor = (scope as { BarcodeDetector?: BarcodeDetectorCtor }).BarcodeDetector;
  return typeof ctor === "function" ? ctor : null;
}

/** True when this browser can both open a camera and detect QR codes. */
export function canScanWithCamera(
  scope: object = globalThis,
  nav: { mediaDevices?: { getUserMedia?: unknown } } | undefined = typeof navigator ===
  "undefined"
    ? undefined
    : navigator,
): boolean {
  return (
    getBarcodeDetector(scope) !== null &&
    typeof nav?.mediaDevices?.getUserMedia === "function"
  );
}
