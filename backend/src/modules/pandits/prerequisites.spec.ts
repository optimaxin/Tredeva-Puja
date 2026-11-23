import { buildChecklist } from './checklist.js';
import { computePrerequisites } from './prerequisites.js';
import type { PanditRecord } from './repositories/records.js';
import { createPanditsKit } from './testing/kit.js';

describe('buildChecklist', () => {
  it('flags every missing piece of an empty application', () => {
    const kit = createPanditsKit();
    const p: PanditRecord = kit.mem.pandits.seed(kit.applicant().id);
    expect(buildChecklist(p, [], null)).toEqual({
      complete: false,
      missing: [
        'fullName',
        'dateOfBirth',
        'photo',
        'aadhaar',
        'pan',
        'education',
        'experience',
        'specializations',
        'languages',
        'serviceArea',
        'bank',
      ],
    });
  });

  it('treats a blank name as missing and a complete application as complete', async () => {
    const kit = createPanditsKit();
    const u = kit.applicant();
    await kit.fillApplication(u.id);
    const rec = (await kit.mem.pandits.findByUserId(u.id))!;
    const docs = await kit.mem.pandits.listDocuments(rec.id);
    const bank = await kit.mem.pandits.findBank(rec.id);
    expect(buildChecklist(rec, docs, bank)).toEqual({ complete: true, missing: [] });
    expect(buildChecklist({ ...rec, fullName: '   ' }, docs, bank).missing).toEqual(['fullName']);
    expect(buildChecklist({ ...rec, experienceYears: null }, docs, bank).missing).toEqual([
      'experience',
    ]);
    expect(
      buildChecklist(
        rec,
        docs.filter((d) => d.kind !== 'pan'),
        bank,
      ).missing,
    ).toEqual(['pan']);
  });

  it('aadhaar and pan need both the document and the number', async () => {
    const kit = createPanditsKit();
    const u = kit.applicant();
    await kit.fillApplication(u.id);
    const rec = (await kit.mem.pandits.findByUserId(u.id))!;
    const docs = await kit.mem.pandits.listDocuments(rec.id);
    const bank = await kit.mem.pandits.findBank(rec.id);
    expect(buildChecklist({ ...rec, aadhaarHash: null }, docs, bank).missing).toEqual(['aadhaar']);
    expect(buildChecklist({ ...rec, panHash: null }, docs, bank).missing).toEqual(['pan']);
    expect(
      buildChecklist(
        rec,
        docs.filter((d) => d.kind !== 'aadhaar'),
        bank,
      ).missing,
    ).toEqual(['aadhaar']);
  });

  it('0 years of experience is a valid answer', async () => {
    const kit = createPanditsKit();
    const u = kit.applicant();
    await kit.fillApplication(u.id);
    await kit.application.patch(u.id, { experienceYears: 0 });
    expect((await kit.application.get(u.id)).checklist.complete).toBe(true);
  });
});

describe('computePrerequisites', () => {
  const mod = (slug: string, over = {}) => ({
    id: slug,
    slug,
    titleEn: slug,
    titleHi: null,
    descriptionEn: null,
    descriptionHi: null,
    videoUrl: 'https://x.test/v',
    required: true,
    position: 0,
    quiz: null,
    passPercent: 70,
    ...over,
  });
  const quiz = [{ id: 'q', text: { en: 'q' }, options: [{ en: 'a' }], correctIndex: 0 }];

  it('is met when nothing is required', () => {
    expect(
      computePrerequisites({ modules: [], progress: [], policies: [], acks: new Map() }),
    ).toEqual({
      met: true,
      missing: [],
    });
  });

  it('needs the video, and the quiz when the module has one', () => {
    const modules = [mod('a'), mod('b', { quiz })];
    const watched = {
      videoCompletedAt: new Date(),
      attempts: 0,
      bestScorePercent: null,
      passedAt: null,
    };
    const r = computePrerequisites({
      modules,
      progress: [
        { moduleId: 'a', ...watched },
        { moduleId: 'b', ...watched },
      ],
      policies: [],
      acks: new Map(),
    });
    expect(r.missing).toEqual(['training:b']);
    const r2 = computePrerequisites({
      modules,
      progress: [
        { moduleId: 'a', ...watched },
        { moduleId: 'b', ...watched, passedAt: new Date() },
      ],
      policies: [],
      acks: new Map(),
    });
    expect(r2.met).toBe(true);
  });

  it('a passed quiz without the video does not count', () => {
    const r = computePrerequisites({
      modules: [mod('b', { quiz })],
      progress: [
        {
          moduleId: 'b',
          videoCompletedAt: null,
          attempts: 1,
          bestScorePercent: 100,
          passedAt: new Date(),
        },
      ],
      policies: [],
      acks: new Map(),
    });
    expect(r.missing).toEqual(['training:b']);
  });

  it('ignores optional modules and policies', () => {
    const r = computePrerequisites({
      modules: [mod('opt', { required: false })],
      progress: [],
      policies: [
        {
          id: 'p',
          kind: 'privacy',
          version: 1,
          titleEn: 't',
          titleHi: null,
          bodyEn: 'b',
          bodyHi: null,
          required: false,
        },
      ],
      acks: new Map(),
    });
    expect(r.met).toBe(true);
  });
});
