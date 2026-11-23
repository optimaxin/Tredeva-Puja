import { describe, expect, it } from 'vitest';
import { AdminContentService } from './admin-content.service.js';
import { createModuleSchema } from './dto/admin-content-schemas.js';
import { codeOf } from './testing/helpers.js';
import { createPanditsKit } from './testing/kit.js';

const setup = () => {
  const kit = createPanditsKit();
  const service = new AdminContentService(kit.mem.training);
  const actor = kit.adminUser();
  return { kit, service, actor, meta: kit.meta };
};
const mod = (over: Record<string, unknown> = {}) =>
  createModuleSchema.parse({
    slug: 'dress-code',
    titleEn: 'Dress code',
    videoUrl: 'https://videos.example.com/dress.mp4',
    ...over,
  });
const quiz = [
  {
    id: 'q1',
    text: { en: 'Q?' },
    options: [{ en: 'A' }, { en: 'B' }, { en: 'C' }],
    correctIndex: 2,
  },
];

describe('AdminContentService: training modules', () => {
  it('creates a module, lists it with the answers, and audits without the quiz content', async () => {
    const { kit, service, actor, meta } = setup();
    const created = await service.createModule(actor, mod({ quiz, position: 2 }), meta);
    expect(created).toMatchObject({ slug: 'dress-code', position: 2, passPercent: 70 });
    const { items } = await service.listModules();
    expect(items).toHaveLength(1);
    expect(items[0]!.quiz?.[0]?.correctIndex).toBe(2);

    const row = kit.identity.store.audit.at(-1)!;
    expect(row).toMatchObject({
      actorUserId: actor.id,
      action: 'training.module.create',
      targetType: 'training_module',
      targetId: created.id,
      before: null,
      after: { slug: 'dress-code', questionCount: 1 },
    });
    expect(JSON.stringify(row)).not.toContain('correctIndex');
  });

  it('409 SLUG_TAKEN on a duplicate slug (create and update)', async () => {
    const { service, actor, meta } = setup();
    await service.createModule(actor, mod(), meta);
    expect(await codeOf(service.createModule(actor, mod(), meta))).toBe('SLUG_TAKEN');
    const other = await service.createModule(actor, mod({ slug: 'second-one' }), meta);
    expect(await codeOf(service.updateModule(actor, other.id, { slug: 'dress-code' }, meta))).toBe(
      'SLUG_TAKEN',
    );
  });

  it('updates only the given fields; quiz: null makes it video-only', async () => {
    const { kit, service, actor, meta } = setup();
    const created = await service.createModule(actor, mod({ quiz }), meta);
    const updated = await service.updateModule(
      actor,
      created.id,
      { titleEn: 'New title', quiz: null },
      meta,
    );
    expect(updated).toMatchObject({
      titleEn: 'New title',
      quiz: null,
      slug: 'dress-code',
      passPercent: 70,
    });
    expect(kit.identity.store.audit.at(-1)).toMatchObject({
      action: 'training.module.update',
      before: { questionCount: 1 },
      after: { questionCount: 0, changed: ['titleEn', 'quiz'] },
    });
  });

  it('404 MODULE_NOT_FOUND for an unknown or retired module', async () => {
    const { service, actor, meta } = setup();
    const id = '00000000-0000-4000-8000-000000000000';
    expect(await codeOf(service.updateModule(actor, id, { titleEn: 'x' }, meta))).toBe(
      'MODULE_NOT_FOUND',
    );
    expect(await codeOf(service.deleteModule(actor, id, meta))).toBe('MODULE_NOT_FOUND');
    const created = await service.createModule(actor, mod(), meta);
    await service.deleteModule(actor, created.id, meta);
    expect(await codeOf(service.updateModule(actor, created.id, { titleEn: 'x' }, meta))).toBe(
      'MODULE_NOT_FOUND',
    );
    expect(await codeOf(service.deleteModule(actor, created.id, meta))).toBe('MODULE_NOT_FOUND');
  });

  it('delete is a soft delete: gone from the list and from pandits, progress kept', async () => {
    const { kit, service, actor, meta } = setup();
    const created = await service.createModule(actor, mod(), meta);
    const pandit = kit.applicant();
    await kit.application.start(pandit.id);
    await kit.training.completeVideo(pandit.id, created.id, 'en');
    await service.deleteModule(actor, created.id, meta);
    expect((await service.listModules()).items).toHaveLength(0);
    expect((await kit.mem.training.listModules()).map((m) => m.id)).not.toContain(created.id);
    expect(kit.mem.store.progress).toHaveLength(1);
    expect(kit.identity.store.audit.at(-1)).toMatchObject({
      action: 'training.module.delete',
      after: { active: false },
    });
  });

  it('a failed audit row leaves no module behind', async () => {
    const { kit, service, actor, meta } = setup();
    kit.identity.store.auditFault = new Error('audit down');
    await expect(service.createModule(actor, mod(), meta)).rejects.toThrow('audit down');
    kit.identity.store.auditFault = null;
    expect((await service.listModules()).items).toHaveLength(0);
  });
});

describe('AdminContentService: policies', () => {
  const policy = (over: Record<string, unknown> = {}) => ({
    kind: 'pandit_agreement' as const,
    titleEn: 'Pandit agreement',
    titleHi: null,
    bodyEn: 'Terms',
    bodyHi: null,
    required: true,
    ...over,
  });

  it('publishes versions 1, 2, 3 per kind independently and lists them newest first', async () => {
    const { kit, service, actor, meta } = setup();
    const v1 = await service.createPolicy(actor, policy(), meta);
    const v2 = await service.createPolicy(actor, policy({ bodyEn: 'Terms v2' }), meta);
    const other = await service.createPolicy(
      actor,
      policy({ kind: 'code_of_conduct', titleEn: 'Code' }),
      meta,
    );
    expect([v1.version, v2.version, other.version]).toEqual([1, 2, 1]);
    const { items } = await service.listPolicies();
    expect(items.filter((p) => p.kind === 'pandit_agreement').map((p) => p.version)).toEqual([
      2, 1,
    ]);
    expect(kit.identity.store.audit.at(-1)).toMatchObject({
      action: 'policy.create',
      targetId: other.id,
      after: { kind: 'code_of_conduct', version: 1 },
    });
  });

  it('the newest version becomes the one pandits must acknowledge', async () => {
    const { kit, service, actor, meta } = setup();
    await service.createPolicy(actor, policy(), meta);
    const v2 = await service.createPolicy(actor, policy({ bodyEn: 'Terms v2' }), meta);
    const latest = await kit.mem.training.listLatestPolicies();
    expect(latest.map((p) => p.id)).toEqual([v2.id]);
  });
});
