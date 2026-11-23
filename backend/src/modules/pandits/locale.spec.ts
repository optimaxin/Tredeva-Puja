import { pick, resolveLocale } from './locale.js';

describe('resolveLocale', () => {
  it('Accept-Language wins when it names en or hi', () => {
    expect(resolveLocale('hi-IN,hi;q=0.9,en;q=0.8', 'en')).toBe('hi');
    expect(resolveLocale('en-US', 'hi')).toBe('en');
  });
  it('falls back to the stored locale for anything else or nothing', () => {
    expect(resolveLocale('fr-FR', 'hi')).toBe('hi');
    expect(resolveLocale(undefined, 'en')).toBe('en');
    expect(resolveLocale('', 'hi')).toBe('hi');
  });
});

describe('pick', () => {
  it('uses Hindi only when it exists', () => {
    expect(pick('hi', 'English', 'हिन्दी')).toBe('हिन्दी');
    expect(pick('hi', 'English', null)).toBe('English');
    expect(pick('en', 'English', 'हिन्दी')).toBe('English');
  });
});
