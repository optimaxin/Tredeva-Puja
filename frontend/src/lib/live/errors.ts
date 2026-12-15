/** Failure classes for joining a room, so the page can show the right instruction. */
export type JoinFailure =
  "mic-denied" | "camera-denied" | "devices-denied" | "no-device" | "other";

const DENIED = new Set(["NotAllowedError", "SecurityError", "PermissionDeniedError"]);
const MISSING = new Set([
  "NotFoundError",
  "DevicesNotFoundError",
  "OverconstrainedError",
]);

const nameOf = (e: unknown): string =>
  e && typeof e === "object" && "name" in e ? String((e as { name: unknown }).name) : "";
const messageOf = (e: unknown): string =>
  e instanceof Error ? e.message.toLowerCase() : "";

/** Whether a getUserMedia-style error is a permission refusal. */
export const isPermissionDenied = (e: unknown): boolean => DENIED.has(nameOf(e));
export const isDeviceMissing = (e: unknown): boolean => MISSING.has(nameOf(e));

/**
 * Classifies a publish error. livekit-client wraps getUserMedia errors; the browser's message
 * often names the device ("camera", "microphone", "video", "audio").
 */
export function classifyPublishError(
  e: unknown,
  wanted: { camera: boolean },
): JoinFailure {
  if (isPermissionDenied(e)) {
    const m = messageOf(e);
    if (wanted.camera && (m.includes("video") || m.includes("camera")))
      return "camera-denied";
    if (m.includes("audio") || m.includes("microphone")) return "mic-denied";
    return wanted.camera ? "devices-denied" : "mic-denied";
  }
  if (isDeviceMissing(e)) return "no-device";
  return "other";
}
