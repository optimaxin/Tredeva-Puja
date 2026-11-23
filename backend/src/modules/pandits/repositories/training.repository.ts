import type { PolicyKind } from '../../../db/schema/pandit-enums.js';
import type { QuizQuestionRow } from '../../../db/schema/pandits.js';
import type {
  AdminPolicyRecord,
  PolicyRecord,
  TrainingModuleRecord,
  TrainingProgressRecord,
  TxAudit,
} from './records.js';

export const TRAINING_REPOSITORY = Symbol('TRAINING_REPOSITORY');

export type QuizAttemptResult =
  { ok: true; progress: TrainingProgressRecord } | { ok: false; reason: 'exhausted' };

/** The editable fields of a training module (admin). */
export interface TrainingModuleInput {
  slug: string;
  titleEn: string;
  titleHi: string | null;
  descriptionEn: string | null;
  descriptionHi: string | null;
  videoUrl: string;
  required: boolean;
  position: number;
  passPercent: number;
  quiz: QuizQuestionRow[] | null;
}

export interface NewPolicyInput {
  kind: PolicyKind;
  titleEn: string;
  titleHi: string | null;
  bodyEn: string;
  bodyHi: string | null;
  required: boolean;
}

/** Builds the audit row from the state read INSIDE the transaction (so `before` is accurate). */
export type ModuleAuditBuilder = (
  before: TrainingModuleRecord | null,
  after: TrainingModuleRecord | null,
) => TxAudit;

export type SaveModuleResult =
  { ok: true; module: TrainingModuleRecord } | { ok: false; reason: 'slug_taken' | 'not_found' };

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
  /** Creates a module and its audit row in one transaction. */
  createModuleAudited(
    input: TrainingModuleInput,
    actorId: string,
    audit: ModuleAuditBuilder,
  ): Promise<SaveModuleResult>;
  /** Patches an ACTIVE module (null patch fields are real values; absent keys are untouched). */
  updateModuleAudited(
    id: string,
    patch: Partial<TrainingModuleInput>,
    actorId: string,
    audit: ModuleAuditBuilder,
  ): Promise<SaveModuleResult>;
  /** Soft delete (active = false). Progress rows are kept. False when there is no active module. */
  deactivateModuleAudited(id: string, actorId: string, audit: ModuleAuditBuilder): Promise<boolean>;
  /** Every version of every policy, newest version first within each kind. */
  listAllPolicies(): Promise<AdminPolicyRecord[]>;
  /**
   * Inserts the next version of a policy kind (max + 1, serialised per kind) and its audit row in
   * one transaction. Policies are immutable once created.
   */
  createPolicyAudited(
    input: NewPolicyInput,
    actorId: string,
    audit: (created: AdminPolicyRecord) => TxAudit,
  ): Promise<AdminPolicyRecord>;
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
