import { catalogCompact, catalogNorm, cleanAlias, escapeLike } from './text.js';

describe('catalog text normalisation', () => {
  it('lower-cases and turns punctuation and whitespace into single spaces', () => {
    expect(catalogNorm('  Satya-Narayan  Katha! ')).toBe('satya narayan katha');
    expect(catalogNorm('Kaal Sarp Dosh (Nivaran) / Puja & Havan')).toBe(
      'kaal sarp dosh nivaran puja havan',
    );
    expect(catalogNorm('a_b.c,d;e:f')).toBe('a b c d e f');
  });

  it('keeps Devanagari intact, including combining vowel signs', () => {
    expect(catalogNorm('सत्यनारायण कथा')).toBe('सत्यनारायण कथा');
    expect(catalogNorm('  गृह-प्रवेश ')).toBe('गृह प्रवेश');
  });

  it('compacts by removing every space', () => {
    expect(catalogCompact('Satya Narayan')).toBe('satyanarayan');
    expect(catalogCompact('satyanarayan')).toBe(catalogCompact('Satya-Narayan'));
    expect(catalogCompact('सत्य नारायण')).toBe('सत्यनारायण');
  });

  it('composes decomposed Unicode (NFC) so equal-looking input is equal', () => {
    const decomposed = 'क़'; // क + nukta
    expect(catalogNorm(decomposed)).toBe(decomposed.normalize('NFC'));
    expect(cleanAlias(` ${decomposed} `)).toBe(decomposed.normalize('NFC'));
  });

  it('escapes LIKE wildcards', () => {
    expect(escapeLike('50%_off\\')).toBe('50\\%\\_off\\\\');
  });

  it('is empty for blank input', () => {
    expect(catalogNorm(' -- ')).toBe('');
    expect(catalogCompact('')).toBe('');
  });
});
