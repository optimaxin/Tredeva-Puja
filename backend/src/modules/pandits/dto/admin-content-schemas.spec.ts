import { describe, expect, it } from 'vitest';
import {
  createModuleSchema,
  createPolicySchema,
  updateModuleSchema,
} from './admin-content-schemas.js';

const q = (over: Record<string, unknown> = {}) => ({
  id: 'q1',
  text: { en: 'Which direction do you face?' },
  options: [{ en: 'East' }, { en: 'West' }],
  correctIndex: 0,
  ...over,
});
const mod = (over: Record<string, unknown> = {}) => ({
  slug: 'welcome-to-trideva',
  titleEn: 'Welcome',
  videoUrl: 'https://videos.example.com/welcome.mp4',
  ...over,
});

describe('createModuleSchema', () => {
  it('applies the defaults', () => {
    expect(createModuleSchema.parse(mod())).toMatchObject({
      required: true,
      position: 0,
      passPercent: 70,
      quiz: null,
      titleHi: null,
      descriptionEn: null,
    });
  });

  it('accepts a quiz and checks every question', () => {
    expect(
      createModuleSchema.safeParse(mod({ quiz: [q(), q({ id: 'q2', correctIndex: 1 })] })).success,
    ).toBe(true);
  });

  it.each([
    ['correctIndex out of range', { quiz: [q({ correctIndex: 2 })] }],
    ['negative correctIndex', { quiz: [q({ correctIndex: -1 })] }],
    ['one option only', { quiz: [q({ options: [{ en: 'Only' }] })] }],
    [
      'seven options',
      { quiz: [q({ options: Array.from({ length: 7 }, (_, i) => ({ en: `o${i}` })) })] },
    ],
    ['duplicate question ids', { quiz: [q(), q()] }],
    ['empty quiz array', { quiz: [] }],
    ['31 questions', { quiz: Array.from({ length: 31 }, (_, i) => q({ id: `q${i}` })) }],
    ['bad question id', { quiz: [q({ id: 'has space' })] }],
    ['http video', { videoUrl: 'http://videos.example.com/x.mp4' }],
    ['uppercase slug', { slug: 'Welcome' }],
    ['short slug', { slug: 'ab' }],
    ['passPercent 0', { passPercent: 0 }],
    ['passPercent 101', { passPercent: 101 }],
    ['unknown key', { active: true }],
  ])('rejects %s', (_name, over) => {
    expect(createModuleSchema.safeParse(mod(over)).success).toBe(false);
  });
});

describe('updateModuleSchema', () => {
  it('needs at least one field and allows quiz: null', () => {
    expect(updateModuleSchema.safeParse({}).success).toBe(false);
    expect(updateModuleSchema.safeParse({ quiz: null }).success).toBe(true);
    expect(updateModuleSchema.safeParse({ titleHi: '' }).data).toEqual({ titleHi: null });
  });
});

describe('createPolicySchema', () => {
  it('parses a policy and rejects an unknown kind', () => {
    expect(
      createPolicySchema.parse({ kind: 'code_of_conduct', titleEn: 'Code', bodyEn: 'Be kind' }),
    ).toMatchObject({
      required: true,
      titleHi: null,
      bodyHi: null,
    });
    expect(createPolicySchema.safeParse({ kind: 'terms', titleEn: 'x', bodyEn: 'y' }).success).toBe(
      false,
    );
    expect(
      createPolicySchema.safeParse({ kind: 'privacy', titleEn: 'x', bodyEn: '' }).success,
    ).toBe(false);
  });
});
