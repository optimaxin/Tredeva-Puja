import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parsePlaybackPath, verifyPlaybackToken, type TokenVerdict } from '../src/token.js';

interface Vectors {
  verify: {
    name: string;
    secrets: string[];
    videoId: string;
    token: string;
    nowSec: number;
    expect: TokenVerdict;
  }[];
  paths: { path: string; parsed: { videoId: string; token: string; rest: string } | null }[];
}

// The SAME file is run by backend/src/modules/library/playback-token.spec.ts against the API signer/verifier.
const vectors = JSON.parse(
  readFileSync(new URL('./vectors.json', import.meta.url), 'utf8'),
) as Vectors;

describe('Worker token verifier (shared vectors)', () => {
  it.each(vectors.verify)('verify: $name', async (v) => {
    expect(
      await verifyPlaybackToken({
        secrets: v.secrets,
        videoId: v.videoId,
        token: v.token,
        nowSec: v.nowSec,
      }),
    ).toBe(v.expect);
  });

  it.each(vectors.paths)('parses $path', (v) => {
    expect(parsePlaybackPath(v.path)).toEqual(v.parsed);
  });
});
