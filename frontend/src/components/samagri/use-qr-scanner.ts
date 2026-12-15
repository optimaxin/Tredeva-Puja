"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { getBarcodeDetector } from "@/lib/samagri/scanner";

export type ScannerState = "idle" | "starting" | "scanning" | "denied" | "error";

const POLL_MS = 350;

/**
 * Opens the rear camera into `videoRef` and reports the first QR code it reads. The stream is
 * always stopped on `stop()`, after a read, and on unmount. `onDetect` may be async: reads are
 * ignored while it runs.
 */
export function useQrScanner(onDetect: (raw: string) => void | Promise<void>) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const busyRef = useRef(false);
  const detectRef = useRef(onDetect);
  const [state, setState] = useState<ScannerState>("idle");

  useEffect(() => {
    detectRef.current = onDetect;
  }, [onDetect]);

  const stop = useCallback(() => {
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setState("idle");
  }, []);

  const start = useCallback(async () => {
    const Detector = getBarcodeDetector();
    if (!Detector || !navigator.mediaDevices?.getUserMedia) {
      setState("error");
      return;
    }
    setState("starting");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" } },
        audio: false,
      });
      streamRef.current = stream;
      const video = videoRef.current;
      if (!video) {
        stream.getTracks().forEach((t) => t.stop());
        setState("idle");
        return;
      }
      video.srcObject = stream;
      await video.play().catch(() => undefined);
      const detector = new Detector({ formats: ["qr_code"] });
      setState("scanning");
      timerRef.current = setInterval(() => {
        if (busyRef.current || video.readyState < 2) return;
        busyRef.current = true;
        detector
          .detect(video)
          .then(async (codes) => {
            const hit = codes.find((c) => c.rawValue);
            if (hit) {
              stop();
              await detectRef.current(hit.rawValue);
            }
          })
          .catch(() => undefined)
          .finally(() => {
            busyRef.current = false;
          });
      }, POLL_MS);
    } catch (e) {
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
      setState(
        e instanceof DOMException && e.name === "NotAllowedError" ? "denied" : "error",
      );
    }
  }, [stop]);

  useEffect(
    () => () => {
      if (timerRef.current) clearInterval(timerRef.current);
      streamRef.current?.getTracks().forEach((t) => t.stop());
    },
    [],
  );

  return { videoRef, state, start, stop };
}
