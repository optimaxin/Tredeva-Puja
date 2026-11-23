import type { PolicyRecord, TrainingModuleRecord, TrainingProgressRecord } from './records.js';

export const TRAINING_REPOSITORY = Symbol('TRAINING_REPOSITORY');

export type QuizAttemptResult =
  { ok: true; progress: TrainingProgressRecord } | { ok: false; reason: 'exhausted' };

export interface TrainingRepository {
  /** Active modules in `position` order. */
  listModules(): Promise<TrainingModuleRecord[]>;
  findModule(id: string): Promise<TrainingModuleRecord | null>;
  progressFor(panditId: string): Promise<TrainingProgressRecord[]>;
  /** Idempotent: keeps the earliest completion time. */
  markVideoComplete(panditId: string, moduleId: string): Promise<TrainingProgressRecord>;
  /**
   * Records one attempt atomically (attempts + 1, best score, passed_at when `scorePercent >=
   * passPercent`). `exhausted` when `maxAttempts` was already used (nothing is recorded).
   */
  recordQuizAttempt(
    panditId: string,
    moduleId: string,
    scorePercent: number,
    passPercent: number,
    maxAttempts: number,
  ): Promise<QuizAttemptResult>;
  /** The newest version of each policy kind. */
  listLatestPolicies(): Promise<PolicyRecord[]>;
  findPolicy(id: string): Promise<PolicyRecord | null>;
  acks(panditId: string): Promise<Map<string, Date>>;
  /** Idempotent per (pandit, policy): the first acknowledgment (time, ip, user agent) is kept. */
  acknowledge(
    panditId: string,
    policyId: string,
    ip: string | null,
    userAgent: string | null,
  ): Promise<Date>;
}
