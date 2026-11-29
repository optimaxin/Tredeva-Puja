import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { outputPrefix } from '../modules/library/constants.js';
import type { LibraryStorage } from '../modules/library/storage/library-storage.js';

export const PLAYLIST_CONTENT_TYPE = 'application/vnd.apple.mpegurl';
export const SEGMENT_CONTENT_TYPE = 'video/mp2t';
/** Segments never change once written (a re-encode only happens before publishing); playlists may. */
export const SEGMENT_CACHE_CONTROL = 'public, max-age=31536000, immutable';
export const PLAYLIST_CACHE_CONTROL = 'public, max-age=60';

export function contentTypeFor(file: string): { contentType: string; cacheControl: string } {
  if (file.endsWith('.m3u8')) {
    return { contentType: PLAYLIST_CONTENT_TYPE, cacheControl: PLAYLIST_CACHE_CONTROL };
  }
  if (file.endsWith('.ts')) {
    return { contentType: SEGMENT_CONTENT_TYPE, cacheControl: SEGMENT_CACHE_CONTROL };
  }
  throw new Error(`unexpected output file ${file}`);
}

/** Keys a previous encode left that a new one replaces: the master and the rendition folders (never the poster or marker). */
const OLD_OUTPUT = /^(master\.m3u8|v\d+\/[^/]+)$/;

export async function clearPreviousOutput(
  storage: LibraryStorage,
  videoId: string,
): Promise<number> {
  const prefix = outputPrefix(videoId);
  let n = 0;
  for (const key of await storage.list(prefix)) {
    if (OLD_OUTPUT.test(key.slice(prefix.length))) {
      await storage.remove(key);
      n++;
    }
  }
  return n;
}

async function mapLimit<T>(
  items: readonly T[],
  limit: number,
  fn: (x: T) => Promise<void>,
): Promise<void> {
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const item = items[i++]!;
      await fn(item);
    }
  });
  await Promise.all(workers);
}

/**
 * Uploads `<outDir>/master.m3u8` and `<outDir>/<rendition>/{index.m3u8,seg_*.ts}` to `library/<videoId>/...` with the right
 * content types and cache headers. Order matters: segments first, rendition playlists next, the master LAST, so a failed
 * upload never leaves a playable-looking master that points at missing files.
 */
export async function uploadOutput(
  storage: LibraryStorage,
  videoId: string,
  outDir: string,
  renditionNames: readonly string[],
  concurrency = 4,
): Promise<number> {
  const prefix = outputPrefix(videoId);
  const put = async (rel: string) => {
    const { contentType, cacheControl } = contentTypeFor(rel);
    await storage.put(
      `${prefix}${rel}`,
      await readFile(join(outDir, rel)),
      contentType,
      cacheControl,
    );
  };
  let count = 0;
  for (const name of renditionNames) {
    const files = (await readdir(join(outDir, name))).sort();
    const segments = files.filter((f) => f.endsWith('.ts')).map((f) => `${name}/${f}`);
    await mapLimit(segments, concurrency, put);
    await put(`${name}/index.m3u8`);
    count += segments.length + 1;
  }
  await put('master.m3u8');
  return count + 1;
}
