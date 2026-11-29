import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  buildPlaybackPath,
  parsePlaybackPath,
  signPlaybackToken,
  verifyPlaybackToken,
  type TokenVerdict,
} from './playback-token.js';

interface Vectors {
  secret: string;
  videoA: string;
  sign: { secret: string; videoId: string; exp: number; token: string }[];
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

// The SAME file is run by infra/cf-worker/test/token.test.ts against the Worker's Web Crypto verifier.
const vectors = JSON.parse(
  readFileSync(
    fileURLToPath(new URL('../../../../infra/cf-worker/test/vectors.json', import.meta.url)),
    'utf8',
  ),
) as Vectors;

describe('playback token (shared vectors)', () => {
  it.each(vectors.sign)('signs $videoId exp $exp exactly like openssl', (v) => {
    expect(signPlaybackToken(v.secret, v.videoId, v.exp)).toBe(v.token);
  });

  it.each(vectors.verify)('verify: $name', (v) => {
    expect(
      verifyPlaybackToken({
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

  it('refuses to sign garbage and builds the path the player uses', () => {
    expect(() => signPlaybackToken(vectors.secret, 'x', 1893456000)).toThrow();
    expect(() => signPlaybackToken(vectors.secret, vectors.videoA, 0)).toThrow();
    expect(() => signPlaybackToken(vectors.secret, vectors.videoA, 1.5)).toThrow();
    const token = signPlaybackToken(vectors.secret, vectors.videoA, 1893456000);
    const path = buildPlaybackPath(vectors.videoA, token);
    expect(path).toBe(`/p/${vectors.videoA}/${token}/master.m3u8`);
    expect(parsePlaybackPath(path)?.rest).toBe('master.m3u8');
  });
});
