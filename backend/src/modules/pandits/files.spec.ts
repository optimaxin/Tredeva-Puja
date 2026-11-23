import { EXTENSION, sniffMime } from './files.js';
import { JPEG, PDF, PNG } from './testing/kit.js';

describe('sniffMime', () => {
  it('recognises JPEG, PNG, WebP and PDF by their first bytes', () => {
    expect(sniffMime(JPEG)).toBe('image/jpeg');
    expect(sniffMime(PNG)).toBe('image/png');
    expect(sniffMime(PDF)).toBe('application/pdf');
    const webp = Buffer.concat([
      Buffer.from('RIFF'),
      Buffer.from([1, 2, 3, 4]),
      Buffer.from('WEBPVP8 '),
    ]);
    expect(sniffMime(webp)).toBe('image/webp');
  });

  it.each([
    ['empty', Buffer.alloc(0)],
    ['a Windows executable', Buffer.from('MZ\x90\x00\x03\x00\x00\x00')],
    [
      'an SVG (script carrier)',
      Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>x</script></svg>'),
    ],
    ['HTML', Buffer.from('<!doctype html><html></html>')],
    [
      'a RIFF that is not WebP',
      Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WAVEfmt ')]),
    ],
    ['a truncated PNG signature', Buffer.from([0x89, 0x50, 0x4e, 0x47])],
    ['a GIF', Buffer.from('GIF89a......')],
  ])('rejects %s', (_name, bytes) => {
    expect(sniffMime(bytes)).toBeNull();
  });

  it('has an extension for every allowed type', () => {
    expect(EXTENSION).toEqual({
      'image/jpeg': 'jpg',
      'image/png': 'png',
      'image/webp': 'webp',
      'application/pdf': 'pdf',
    });
  });
});
