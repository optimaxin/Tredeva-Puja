import { Inject, Injectable } from '@nestjs/common';
import type { AuditMeta } from '../admin/audit/audit-context.js';
import type { AuthUser } from '../auth/auth.types.js';
import type {
  AdminPolicy,
  AdminTrainingModule,
  CreateModuleInput,
  CreatePolicyInput,
  UpdateModuleInput,
} from './dto/admin-content-schemas.js';
import { moduleNotFound, slugTaken } from './errors.js';
import type { AdminPolicyRecord, TrainingModuleRecord, TxAudit } from './repositories/records.js';
import {
  TRAINING_REPOSITORY,
  type TrainingRepository,
} from './repositories/training.repository.js';

/** Audit rows describe a module without dumping the whole quiz (answers) into the log. */
const summary = (m: TrainingModuleRecord | null) =>
  m === null
    ? null
    : {
        slug: m.slug,
        titleEn: m.titleEn,
        required: m.required,
        position: m.position,
        passPercent: m.passPercent,
        questionCount: m.quiz?.length ?? 0,
      };

const toModule = (m: TrainingModuleRecord): AdminTrainingModule => ({
  id: m.id,
  slug: m.slug,
  titleEn: m.titleEn,
  titleHi: m.titleHi,
  descriptionEn: m.descriptionEn,
  descriptionHi: m.descriptionHi,
  videoUrl: m.videoUrl,
  required: m.required,
  position: m.position,
  passPercent: m.passPercent,
  quiz: m.quiz,
});

const toPolicy = (p: AdminPolicyRecord): AdminPolicy => ({
  id: p.id,
  kind: p.kind,
  version: p.version,
  titleEn: p.titleEn,
  titleHi: p.titleHi,
  bodyEn: p.bodyEn,
  bodyHi: p.bodyHi,
  required: p.required,
  effectiveAt: p.effectiveAt.toISOString(),
  createdAt: p.createdAt.toISOString(),
});

/**
 * Admin CRUD for training modules and policy versions (permissions training.manage /
 * policies.manage are enforced on the controllers). Every write commits its audit row in the same
 * transaction. Policies are immutable: a change is a new version.
 */
@Injectable()
export class AdminContentService {
  constructor(@Inject(TRAINING_REPOSITORY) private readonly training: TrainingRepository) {}

  async listModules(): Promise<{ items: AdminTrainingModule[] }> {
    return { items: (await this.training.listModules()).map(toModule) };
  }

  async createModule(
    actor: AuthUser,
    input: CreateModuleInput,
    meta: AuditMeta,
  ): Promise<AdminTrainingModule> {
    const result = await this.training.createModuleAudited(
      input,
      actor.id,
      (_before, after): TxAudit => ({
        action: 'training.module.create',
        targetType: 'training_module',
        targetId: after?.id ?? '',
        requestId: meta.requestId,
        ip: meta.ip,
        before: null,
        after: summary(after),
      }),
    );
    if (!result.ok) throw slugTaken();
    return toModule(result.module);
  }

  async updateModule(
    actor: AuthUser,
    id: string,
    patch: UpdateModuleInput,
    meta: AuditMeta,
  ): Promise<AdminTrainingModule> {
    const result = await this.training.updateModuleAudited(
      id,
      patch,
      actor.id,
      (before, after): TxAudit => ({
        action: 'training.module.update',
        targetType: 'training_module',
        targetId: id,
        requestId: meta.requestId,
        ip: meta.ip,
        before: summary(before),
        after: { ...summary(after), changed: Object.keys(patch) },
      }),
    );
    if (!result.ok) {
      if (result.reason === 'slug_taken') throw slugTaken();
      throw moduleNotFound();
    }
    return toModule(result.module);
  }

  async deleteModule(actor: AuthUser, id: string, meta: AuditMeta): Promise<void> {
    const done = await this.training.deactivateModuleAudited(id, actor.id, (before): TxAudit => ({
      action: 'training.module.delete',
      targetType: 'training_module',
      targetId: id,
      requestId: meta.requestId,
      ip: meta.ip,
      before: summary(before),
      after: { active: false },
    }));
    if (!done) throw moduleNotFound();
  }

  async listPolicies(): Promise<{ items: AdminPolicy[] }> {
    return { items: (await this.training.listAllPolicies()).map(toPolicy) };
  }

  async createPolicy(
    actor: AuthUser,
    input: CreatePolicyInput,
    meta: AuditMeta,
  ): Promise<AdminPolicy> {
    const created = await this.training.createPolicyAudited(input, actor.id, (p): TxAudit => ({
      action: 'policy.create',
      targetType: 'policy',
      targetId: p.id,
      requestId: meta.requestId,
      ip: meta.ip,
      before: null,
      after: { kind: p.kind, version: p.version, titleEn: p.titleEn, required: p.required },
    }));
    return toPolicy(created);
  }
}
