/**
 * Direct-to-R2 upload (decision 7): a presigned PUT from the browser, with progress. `fetch` has
 * no upload progress, so this uses XMLHttpRequest (injectable for tests). The API never sees the
 * bytes.
 */
import { SOURCE_TYPES } from "./types";

export type UploadProblem = "type" | "empty" | "too-large";

/** Client-side pre-checks; the server re-checks everything (type pinned in the presign, size cap). */
export function validateSource(
  file: { type: string; size: number },
  maxBytes: number,
): UploadProblem | null {
  if (!(SOURCE_TYPES as readonly string[]).includes(file.type)) return "type";
  if (file.size <= 0) return "empty";
  if (file.size > maxBytes) return "too-large";
  return null;
}

/** The default cap (LIBRARY_MAX_SOURCE_MB default 4096), used before the server answers. */
export const DEFAULT_MAX_SOURCE_BYTES = 4096 * 1024 * 1024;

export class UploadError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "UploadError";
  }
}

export interface XhrLike {
  open(method: string, url: string): void;
  setRequestHeader(name: string, value: string): void;
  send(body: Blob): void;
  abort(): void;
  upload: {
    onprogress:
      ((e: { loaded: number; total: number; lengthComputable: boolean }) => void) | null;
  };
  onload: (() => void) | null;
  onerror: (() => void) | null;
  onabort: (() => void) | null;
  status: number;
}

export interface UploadHandle {
  done: Promise<void>;
  abort: () => void;
}

/**
 * PUTs `file` to `url` with the headers the presign pinned (Content-Type at least). `onProgress`
 * receives 0..1. Rejects with UploadError (status 0 = network error or abort).
 */
export function uploadWithProgress(args: {
  url: string;
  file: Blob;
  headers?: Record<string, string>;
  onProgress?: (fraction: number) => void;
  createXhr?: () => XhrLike;
}): UploadHandle {
  const xhr = args.createXhr
    ? args.createXhr()
    : (new XMLHttpRequest() as unknown as XhrLike);
  const done = new Promise<void>((resolve, reject) => {
    xhr.open("PUT", args.url);
    const headers = { "Content-Type": args.file.type, ...args.headers };
    for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && e.total > 0)
        args.onProgress?.(Math.min(1, e.loaded / e.total));
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        args.onProgress?.(1);
        resolve();
      } else
        reject(new UploadError(xhr.status, `upload failed with status ${xhr.status}`));
    };
    xhr.onerror = () => reject(new UploadError(0, "network error"));
    xhr.onabort = () => reject(new UploadError(0, "aborted"));
    xhr.send(args.file);
  });
  return { done, abort: () => xhr.abort() };
}

/** "1.4 GB" / "230 MB" for the file size line. */
export function formatBytes(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  if (bytes >= 1024 ** 2) return `${Math.round(bytes / 1024 ** 2)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
