import { liveKitHostOf, normaliseStreamUrl, type StreamKind } from './stream-url.js';

const ID = 'dQw4w9WgXcQ';
const LK: { liveKitHost: string | null } = { liveKitHost: 'live.tredeva.test' };
const NO_LK: { liveKitHost: string | null } = { liveKitHost: null };
const stream = (u: unknown, o = LK) => normaliseStreamUrl(u, 'stream', o);
const recording = (u: unknown, o = LK) => normaliseStreamUrl(u, 'recording', o);
const EMBED = `https://www.youtube.com/embed/${ID}`;

describe('stream URL normaliser: what is accepted (rebuilt, never echoed)', () => {
  it.each([
    [`https://www.youtube.com/embed/${ID}`, EMBED],
    [`https://youtube.com/embed/${ID}`, EMBED],
    [`https://m.youtube.com/embed/${ID}`, EMBED],
    [`https://www.youtube.com/live/${ID}`, EMBED],
    [`https://youtube.com/live/${ID}`, EMBED],
    [`https://youtu.be/${ID}`, EMBED],
    // trailing slash, surrounding whitespace, and an upper-case host (hosts are case-insensitive)
    [`https://www.youtube.com/embed/${ID}/`, EMBED],
    [`  https://youtu.be/${ID}  `, EMBED],
    [`https://WWW.YOUTUBE.COM/embed/${ID}`, EMBED],
    [`https://YouTu.be/${ID}`, EMBED],
    // the default port is not a port
    [`https://www.youtube.com:443/embed/${ID}`, EMBED],
  ])('%s -> embed URL', (input, expected) => {
    expect(stream(input)).toBe(expected);
  });

  it('drops the query string and the fragment: nothing is passed through', () => {
    for (const tail of [
      '?autoplay=1',
      '?si=abcDEF123',
      '?feature=share',
      '?origin=https://evil.example&enablejsapi=1',
      '?list=PLxyz',
      '#t=30',
      '?a=1#b',
    ]) {
      expect(stream(`https://youtu.be/${ID}${tail}`)).toBe(EMBED);
      expect(stream(`https://www.youtube.com/live/${ID}${tail}`)).toBe(EMBED);
    }
    expect(stream(`https://www.youtube.com/embed/${ID}?autoplay=1`)).not.toContain('?');
  });

  it('the configured LiveKit host (and only it): https, a plain path, no query, host lower-cased', () => {
    expect(stream('https://live.tredeva.test/room/abc-123', LK)).toBe(
      'https://live.tredeva.test/room/abc-123',
    );
    expect(stream('https://LIVE.Tredeva.TEST/watch/slot-1?token=secret#x', LK)).toBe(
      'https://live.tredeva.test/watch/slot-1',
    );
    // not configured: refused
    expect(stream('https://live.tredeva.test/room/abc', NO_LK)).toBeNull();
    // look-alikes, sub-domains and a path that is not a plain path
    for (const bad of [
      'https://live.tredeva.test.evil.example/room/abc',
      'https://evil-live.tredeva.test/room/abc',
      'https://sub.live.tredeva.test/room/abc',
      'https://live.tredeva.test./room/abc',
      'https://live.tredeva.test/',
      'https://live.tredeva.test',
      'https://live.tredeva.test/../admin',
      'https://live.tredeva.test/a/../b',
      'https://live.tredeva.test//x',
      'https://live.tredeva.test/%2e%2e/x',
      'https://live.tredeva.test/a b',
      'https://live.tredeva.test:8443/room/abc',
      'http://live.tredeva.test/room/abc',
    ]) {
      expect(stream(bad, LK)).toBeNull();
    }
  });
});

describe('stream URL normaliser: evasion cases are all refused', () => {
  const rejected: [string, unknown][] = [
    ['javascript scheme', `javascript:alert(1)//youtube.com/embed/${ID}`],
    ['javascript with a newline', `java\nscript:alert(1)`],
    ['data scheme', 'data:text/html,<script>alert(1)</script>'],
    ['http (not https)', `http://www.youtube.com/embed/${ID}`],
    ['protocol-relative', `//www.youtube.com/embed/${ID}`],
    ['no scheme', `www.youtube.com/embed/${ID}`],
    ['ftp', `ftp://youtu.be/${ID}`],
    ['userinfo before a trusted host', `https://evil.example@www.youtube.com/embed/${ID}`],
    ['trusted host as userinfo', `https://www.youtube.com@evil.example/embed/${ID}`],
    ['trusted host as userinfo with a colon', `https://youtube.com:pw@evil.example/embed/${ID}`],
    ['empty userinfo', `https://@www.youtube.com/embed/${ID}`],
    ['@ in the query', `https://youtu.be/${ID}?x=a@b`],
    ['backslash host trick', `https://evil.example\\@www.youtube.com/embed/${ID}`],
    ['backslash path', `https://www.youtube.com\\embed\\${ID}`],
    ['look-alike host (suffix)', `https://www.youtube.com.evil.example/embed/${ID}`],
    ['look-alike host (prefix)', `https://evilyoutube.com/embed/${ID}`],
    ['look-alike host (dash)', `https://www-youtube.com/embed/${ID}`],
    ['look-alike host (digit)', `https://www.y0utube.com/embed/${ID}`],
    ['look-alike host (typo)', `https://www.youtub.com/embed/${ID}`],
    ['sub-domain trick', `https://youtube.com.evil.example/live/${ID}`],
    ['unicode look-alike host', `https://www.yоutube.com/embed/${ID}`],
    ['punycode look-alike host', `https://xn--outube-6nf.com/embed/${ID}`],
    ['trailing-dot host', `https://www.youtube.com./embed/${ID}`],
    ['other port', `https://www.youtube.com:8443/embed/${ID}`],
    ['IP literal', `https://142.250.80.46/embed/${ID}`],
    ['nocookie host (not on the list)', `https://www.youtube-nocookie.com/embed/${ID}`],
    ['shorts', `https://www.youtube.com/shorts/${ID}`],
    ['channel', 'https://www.youtube.com/@somechannel'],
    ['playlist embed', 'https://www.youtube.com/embed/videoseries?list=PLabc'],
    ['channel live embed', 'https://www.youtube.com/embed/live_stream?channel=UCabc'],
    ['id too short', 'https://youtu.be/abc'],
    ['id too long', `https://youtu.be/${ID}extra`],
    ['id with a bad character', 'https://youtu.be/dQw4w9WgXc!'],
    ['percent-encoded path', `https://www.youtube.com/embed/%64Qw4w9WgXcQ`],
    ['encoded slash', `https://www.youtube.com/embed%2F${ID}`],
    ['extra path segment', `https://www.youtube.com/embed/${ID}/extra`],
    ['path traversal', `https://www.youtube.com/embed/../embed/${ID}`],
    ['double slash', `https://www.youtube.com//embed/${ID}`],
    ['upper-case path', `https://www.youtube.com/EMBED/${ID}`],
    ['embedded tab in the host', `https://www.you\ttube.com/embed/${ID}`],
    ['embedded newline', `https://www.youtube.com/embed/${ID}\nhttps://evil.example`],
    ['space', `https://www.youtube.com/embed/${ID} https://evil.example`],
    ['NUL', `https://www.youtube.com/embed/${ID}\u0000`],
    ['an iframe', `<iframe src="https://www.youtube.com/embed/${ID}"></iframe>`],
    ['a quote', `https://www.youtube.com/embed/${ID}"onload="x`],
    ['an angle bracket', `https://youtu.be/${ID}<script>`],
    ['empty', ''],
    ['spaces only', '   '],
    ['not a URL', 'hello'],
    ['too long', `https://youtu.be/${ID}?${'a'.repeat(400)}`],
  ];
  it.each(rejected)('%s', (_name, input) => {
    expect(stream(input)).toBeNull();
    expect(recording(input)).toBeNull();
  });

  it('non-strings are refused', () => {
    for (const v of [null, undefined, 42, {}, [], true, ['https://youtu.be/' + ID]]) {
      expect(stream(v)).toBeNull();
    }
  });

  it('never throws, whatever it is given', () => {
    const nasty = [
      'https://',
      'https://%',
      'https://[::1',
      'https:///youtu.be/x',
      '￿',
      'https://youtu.be/\uD800',
    ];
    for (const v of nasty) expect(() => stream(v)).not.toThrow();
  });
});

describe('recording links', () => {
  it('a watch page is refused as a STREAM (it is not an embed)', () => {
    expect(stream(`https://www.youtube.com/watch?v=${ID}`)).toBeNull();
  });

  it('are rebuilt as a watch link for YouTube (a link, never an iframe) and as the plain path for LiveKit', () => {
    const watch = `https://www.youtube.com/watch?v=${ID}`;
    expect(recording(`https://youtu.be/${ID}?si=zzz`)).toBe(watch);
    expect(recording(`https://www.youtube.com/live/${ID}`)).toBe(watch);
    expect(recording(`https://www.youtube.com/embed/${ID}`)).toBe(watch);
    expect(recording(`https://www.youtube.com/watch?v=${ID}&list=PLx&t=9&autoplay=1`)).toBe(watch);
    expect(recording('https://live.tredeva.test/rec/slot-1.mp4?sig=1')).toBe(
      'https://live.tredeva.test/rec/slot-1.mp4',
    );
  });

  it('a watch page is only for recordings, and needs a real id', () => {
    expect(recording('https://www.youtube.com/watch?v=short')).toBeNull();
    expect(recording('https://www.youtube.com/watch')).toBeNull();
    expect(recording('https://www.youtube.com/watch?v=videoseries')).toBeNull();
    expect(recording('https://vimeo.com/123456')).toBeNull();
    expect(recording('https://drive.google.com/file/d/abc/view')).toBeNull();
  });

  it.each<StreamKind>(['stream', 'recording'])(
    '%s: the output has no query string except the recording watch id',
    (kind) => {
      const out = normaliseStreamUrl(`https://youtu.be/${ID}?a=1&b=2`, kind, LK)!;
      expect(out.includes('a=1') || out.includes('b=2')).toBe(false);
    },
  );
});

describe('liveKitHostOf', () => {
  it('takes the host of the configured server URL', () => {
    expect(liveKitHostOf('wss://Live.Tredeva.test')).toBe('live.tredeva.test');
    expect(liveKitHostOf('https://live.tredeva.test:7880/path')).toBe('live.tredeva.test');
    expect(liveKitHostOf(undefined)).toBeNull();
    expect(liveKitHostOf('')).toBeNull();
    expect(liveKitHostOf('not a url')).toBeNull();
  });
});
