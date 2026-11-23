import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { DbService } from '../../../db/db.module.js';
import { adminAuditLog } from '../../../db/schema/admin-audit-log.js';
import { redactPii } from '../../admin/pii-mask.js';
import { uniqueViolationConstraint } from './pg-errors.js';
import {
  panditPolicyAcks,
  panditTrainingProgress,
  policies,
  trainingModules,
} from '../../../db/schema/pandits.js';
import type {
  AdminPolicyRecord,
  PolicyRecord,
  TrainingModuleRecord,
  TrainingProgressRecord,
  TxAudit,
} from '../repositories/records.js';
import type {
  ModuleAuditBuilder,
  NewPolicyInput,
  QuizAttemptResult,
  SaveModuleResult,
  TrainingModuleInput,
  TrainingRepository,
} from '../repositories/training.repository.js';

type Tx = Parameters<Parameters<DbService['client']['transaction']>[0]>[0];

const moduleColumns = {
  id: trainingModules.id,
  slug: trainingModules.slug,
  titleEn: trainingModules.titleEn,
  titleHi: trainingModules.titleHi,
  descriptionEn: trainingModules.descriptionEn,
  descriptionHi: trainingModules.descriptionHi,
  videoUrl: trainingModules.videoUrl,
  required: trainingModules.required,
  position: trainingModules.position,
  quiz: trainingModules.quiz,
  passPercent: trainingModules.passPercent,
};

const progressColumns = {
  moduleId: panditTrainingProgress.moduleId,
  videoCompletedAt: panditTrainingProgress.videoCompletedAt,
  attempts: panditTrainingProgress.attempts,
  bestScorePercent: panditTrainingProgress.bestScorePercent,
  passedAt: panditTrainingProgress.passedAt,
};

const policyColumns = {
  id: policies.id,
  kind: policies.kind,
  version: policies.version,
  titleEn: policies.titleEn,
  titleHi: policies.titleHi,
  bodyEn: policies.bodyEn,
  bodyHi: policies.bodyHi,
  required: policies.required,
};

const adminPolicyColumns = {
  ...policyColumns,
  effectiveAt: policies.effectiveAt,
  createdAt: policies.createdAt,
};

@Injectable()
export class DrizzleTrainingRepository implements TrainingRepository {
  constructor(private readonly dbService: DbService) {}

  private get db() {
    return this.dbService.client;
  }

  listModules(): Promise<TrainingModuleRecord[]> {
    return this.db
      .select(moduleColumns)
      .from(trainingModules)
      .where(eq(trainingModules.active, true))
      .orderBy(asc(trainingModules.position), asc(trainingModules.slug));
  }

  async findModule(id: string): Promise<TrainingModuleRecord | null> {
    const [row] = await this.db
      .select(moduleColumns)
      .from(trainingModules)
      .where(and(eq(trainingModules.id, id), eq(trainingModules.active, true)));
    return row ?? null;
  }

  progressFor(panditId: string): Promise<TrainingProgressRecord[]> {
    return this.db
      .select(progressColumns)
      .from(panditTrainingProgress)
      .where(eq(panditTrainingProgress.panditId, panditId));
  }

  async markVideoComplete(panditId: string, moduleId: string): Promise<TrainingProgressRecord> {
    const [row] = await this.db
      .insert(panditTrainingProgress)
      .values({ panditId, moduleId, videoCompletedAt: sql`now()` })
      .onConflictDoUpdate({
        target: [panditTrainingProgress.panditId, panditTrainingProgress.moduleId],
        set: {
          videoCompletedAt: sql`coalesce(${panditTrainingProgress.videoCompletedAt}, now())`,
        },
      })
      .returning(progressColumns);
    if (!row) throw new Error('training progress upsert returned no row');
    return row;
  }

  async recordQuizAttempt(
    panditId: string,
    moduleId: string,
    scorePercent: number,
    passPercent: number,
    maxAttempts: number,
  ): Promise<QuizAttemptResult> {
    // Atomic: the WHERE on attempts makes the cap race-free; a missing row is created first.
    await this.db
      .insert(panditTrainingProgress)
      .values({ panditId, moduleId })
      .onConflictDoNothing();
    const [row] = await this.db
      .update(panditTrainingProgress)
      .set({
        attempts: sql`${panditTrainingProgress.attempts} + 1`,
        bestScorePercent: sql`greatest(coalesce(${panditTrainingProgress.bestScorePercent}, 0), ${scorePercent}::int)`,
        passedAt:
          scorePercent >= passPercent
            ? sql`coalesce(${panditTrainingProgress.passedAt}, now())`
            : sql`${panditTrainingProgress.passedAt}`,
      })
      .where(
        and(
          eq(panditTrainingProgress.panditId, panditId),
          eq(panditTrainingProgress.moduleId, moduleId),
          sql`${panditTrainingProgress.attempts} < ${maxAttempts}`,
        ),
      )
      .returning(progressColumns);
    return row ? { ok: true, progress: row } : { ok: false, reason: 'exhausted' };
  }

  listLatestPolicies(): Promise<PolicyRecord[]> {
    return this.db
      .selectDistinctOn([policies.kind], policyColumns)
      .from(policies)
      .orderBy(policies.kind, sql`${policies.version} desc`);
  }

  async findPolicy(id: string): Promise<PolicyRecord | null> {
    const [row] = await this.db.select(policyColumns).from(policies).where(eq(policies.id, id));
    return row ?? null;
  }

  async acks(panditId: string): Promise<Map<string, Date>> {
    const rows = await this.db
      .select({ policyId: panditPolicyAcks.policyId, ackedAt: panditPolicyAcks.ackedAt })
      .from(panditPolicyAcks)
      .where(eq(panditPolicyAcks.panditId, panditId));
    return new Map(rows.map((r) => [r.policyId, r.ackedAt]));
  }

  async acknowledge(
    panditId: string,
    policyId: string,
    ip: string | null,
    userAgent: string | null,
  ): Promise<Date> {
    await this.db
      .insert(panditPolicyAcks)
      .values({ panditId, policyId, ipAddress: ip, userAgent: userAgent?.slice(0, 300) ?? null })
      .onConflictDoNothing();
    const [row] = await this.db
      .select({ ackedAt: panditPolicyAcks.ackedAt })
      .from(panditPolicyAcks)
      .where(and(eq(panditPolicyAcks.panditId, panditId), eq(panditPolicyAcks.policyId, policyId)));
    if (!row) throw new Error('policy ack missing after insert');
    return row.ackedAt;
  }

  // ------------------------------------------------------------------ admin CRUD

  private async insertAudit(tx: Tx, actorId: string, a: TxAudit): Promise<void> {
    await tx.insert(adminAuditLog).values({
      actorUserId: actorId,
      action: a.action,
      targetType: a.targetType,
      targetId: a.targetId,
      before: redactPii(a.before),
      after: redactPii(a.after),
      requestId: a.requestId,
      ip: a.ip,
    });
  }

  async createModuleAudited(
    input: TrainingModuleInput,
    actorId: string,
    audit: ModuleAuditBuilder,
  ): Promise<SaveModuleResult> {
    try {
      return await this.db.transaction(async (tx) => {
        const [row] = await tx
          .insert(trainingModules)
          .values({
            slug: input.slug,
            titleEn: input.titleEn,
            titleHi: input.titleHi,
            descriptionEn: input.descriptionEn,
            descriptionHi: input.descriptionHi,
            videoUrl: input.videoUrl,
            required: input.required,
            position: input.position,
            passPercent: input.passPercent,
            quiz: input.quiz,
          })
          .returning(moduleColumns);
        if (!row) throw new Error('training module insert returned no row');
        await this.insertAudit(tx, actorId, audit(null, row));
        return { ok: true as const, module: row };
      });
    } catch (err) {
      if (uniqueViolationConstraint(err) === 'training_modules_slug_key') {
        return { ok: false, reason: 'slug_taken' };
      }
      throw err;
    }
  }

  async updateModuleAudited(
    id: string,
    patch: Partial<TrainingModuleInput>,
    actorId: string,
    audit: ModuleAuditBuilder,
  ): Promise<SaveModuleResult> {
    try {
      return await this.db.transaction(async (tx) => {
        const [before] = await tx
          .select(moduleColumns)
          .from(trainingModules)
          .where(and(eq(trainingModules.id, id), eq(trainingModules.active, true)))
          .for('update');
        if (!before) return { ok: false as const, reason: 'not_found' as const };
        const set = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
        const [row] =
          Object.keys(set).length === 0
            ? [before]
            : await tx
                .update(trainingModules)
                .set(set)
                .where(eq(trainingModules.id, id))
                .returning(moduleColumns);
        if (!row) throw new Error('training module update returned no row');
        await this.insertAudit(tx, actorId, audit(before, row));
        return { ok: true as const, module: row };
      });
    } catch (err) {
      if (uniqueViolationConstraint(err) === 'training_modules_slug_key') {
        return { ok: false, reason: 'slug_taken' };
      }
      throw err;
    }
  }

  async deactivateModuleAudited(
    id: string,
    actorId: string,
    audit: ModuleAuditBuilder,
  ): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      const [before] = await tx
        .select(moduleColumns)
        .from(trainingModules)
        .where(and(eq(trainingModules.id, id), eq(trainingModules.active, true)))
        .for('update');
      if (!before) return false;
      await tx.update(trainingModules).set({ active: false }).where(eq(trainingModules.id, id));
      await this.insertAudit(tx, actorId, audit(before, null));
      return true;
    });
  }

  listAllPolicies(): Promise<AdminPolicyRecord[]> {
    return this.db
      .select(adminPolicyColumns)
      .from(policies)
      .orderBy(asc(policies.kind), desc(policies.version));
  }

  async createPolicyAudited(
    input: NewPolicyInput,
    actorId: string,
    audit: (created: AdminPolicyRecord) => TxAudit,
  ): Promise<AdminPolicyRecord> {
    return this.db.transaction(async (tx) => {
      // Serialise concurrent publishes of the same kind so versions are gapless and unique.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'policies:' + input.kind}))`);
      const [latest] = await tx
        .select({ version: sql<number>`coalesce(max(${policies.version}), 0)::int` })
        .from(policies)
        .where(eq(policies.kind, input.kind));
      const [row] = await tx
        .insert(policies)
        .values({
          kind: input.kind,
          version: (latest?.version ?? 0) + 1,
          titleEn: input.titleEn,
          titleHi: input.titleHi,
          bodyEn: input.bodyEn,
          bodyHi: input.bodyHi,
          required: input.required,
        })
        .returning(adminPolicyColumns);
      if (!row) throw new Error('policy insert returned no row');
      await this.insertAudit(tx, actorId, audit(row));
      return row;
    });
  }
}
