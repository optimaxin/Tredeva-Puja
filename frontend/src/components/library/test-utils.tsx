import { vi } from "vitest";
import type { HlsInstance, HlsStatic } from "./hls-loader";
import type { VideoDetail } from "@/lib/library/types";

export const video = (over: Partial<VideoDetail> = {}): VideoDetail => ({
  slug: "ganesh-puja",
  titleEn: "Ganesh Puja",
  titleHi: "गणेश पूजा",
  posterUrl: null,
  durationSeconds: 600,
  difficulty: "beginner",
  access: "free",
  descriptionEn: "A short guide.",
  descriptionHi: "",
  markers: {
    steps: [
      { id: "s1", startMs: 0, titleEn: "Sankalp", titleHi: "संकल्प" },
      { id: "s2", startMs: 60_000, titleEn: "Aarti", titleHi: "आरती" },
    ],
    mantras: [
      {
        id: "m1",
        startMs: 10_000,
        endMs: 20_000,
        textHi: "ॐ गणेशाय नमः",
        transliteration: "om ganeshaya namah",
        textEn: "Salutations to Ganesha",
      },
    ],
  },
  ...over,
});

export class FakeHls {
  static supported = true;
  static instances: FakeHls[] = [];
  static Events = { MANIFEST_PARSED: "m", ERROR: "e", LEVEL_SWITCHED: "l" };
  static isSupported() {
    return FakeHls.supported;
  }
  config: Record<string, unknown>;
  handlers: Record<string, (e: string, d: never) => void> = {};
  levels = [{ height: 480 }, { height: 720 }, { height: 1080 }];
  currentLevel = -1;
  loaded: string[] = [];
  loadSource = vi.fn((u: string) => void this.loaded.push(u));
  attachMedia = vi.fn();
  startLoad = vi.fn();
  recoverMediaError = vi.fn();
  destroy = vi.fn();
  constructor(config: Record<string, unknown> = {}) {
    this.config = config;
    FakeHls.instances.push(this);
  }
  on(event: string, cb: (e: string, d: never) => void) {
    this.handlers[event] = cb;
  }
  emit(event: string, data: unknown) {
    this.handlers[event]?.(event, data as never);
  }
}
export const fakeHlsLoader = async () => FakeHls as unknown as HlsStatic;
export type { HlsInstance };

/** jsdom does not implement media playback: a small controllable stand-in on the prototype. */
export function stubMedia() {
  const proto = HTMLMediaElement.prototype as unknown as Record<string, unknown>;
  Object.defineProperty(proto, "currentTime", {
    configurable: true,
    get(this: { _t?: number }) {
      return this._t ?? 0;
    },
    set(this: { _t?: number }, v: number) {
      this._t = v;
    },
  });
  Object.defineProperty(proto, "paused", {
    configurable: true,
    get(this: { _p?: boolean }) {
      return this._p ?? true;
    },
  });
  Object.defineProperty(proto, "duration", {
    configurable: true,
    get() {
      return 600;
    },
  });
  proto.play = function (this: HTMLMediaElement & { _p?: boolean }) {
    this._p = false;
    this.dispatchEvent(new Event("play"));
    return Promise.resolve();
  };
  proto.pause = function (this: HTMLMediaElement & { _p?: boolean }) {
    this._p = true;
    this.dispatchEvent(new Event("pause"));
  };
}

export function resetHls() {
  FakeHls.instances = [];
  FakeHls.supported = true;
}

export function setTime(el: HTMLVideoElement, seconds: number) {
  (el as unknown as { _t: number })._t = seconds;
  el.dispatchEvent(new Event("timeupdate"));
}
