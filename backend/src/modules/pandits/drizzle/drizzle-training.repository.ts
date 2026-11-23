import { Injectable } from '@nestjs/common';
import { and, asc, eq, sql } from 'drizzle-orm';
import { DbService } from '../../../db/db.module.js';
import {
  panditPolicyAcks,
  panditTrainingProgress,
  policies,
  trainingModules,
} from '../../../db/schema/pandits.js';
import type {
  PolicyRecord,
  TrainingModuleRecord,
  TrainingProgressRecord,
} from '../repositories/records.js';
import type { QuizAttemptResult, TrainingRepository } from '../repositories/training.repository.js';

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
}
