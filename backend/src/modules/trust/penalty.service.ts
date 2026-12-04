import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import * as Sentry from '@sentry/node';
import { buildPage, parsePageQuery, type Page } from '../../common/pagination/index.js';
import type { AuditMeta } from '../admin/audit/audit-context.js';
import type { AuthUser } from '../auth/auth.types.js';
import { BOOKING_CLOCK, systemClock, type Clock } from '../bookings/clock.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { PanditVerificationService } from '../pandits/pandit-verification.service.js';
import { PANDITS_REPOSITORY, type PanditsRepository } from '../pandits/repositories/pandits.repository.js';
import { DEDUCTION_PORT, type DeductionPort } from '../payouts/payout-ports.js';
import type {
  DecidePenaltyBody,
  PanditPenaltyListQuery,
  PanditPenaltyView,
  PenaltyListQuery,
  PenaltyView,
  ProposePenaltyBody,
} from './dto/ops-schemas.js';
import { ladderPlan, ladderStep } from './penalty-ladder.js';
import {
  flagNotAboutPandit,
  flagNotFound,
  flagNotReviewed,
  panditNotFound,
  penaltyExists,
  penaltyNotFound,
  penaltyNotProposed,
  selfApproval,
} from './trust.errors.js';
import { TRUST_OPS_REPOSITORY, type PenaltyRecord, type TrustOpsRepository } from './trust-ops.repository.js';
import { TRUST_REPOSITORY, type TrustRepository } from './trust.repository.js';

const DAY_MS = 86_400_000;
const isCursor = (v: Record<string, unknown>): v is { ts: string; id: string } =>
  typeof v.ts === 'string' && typeof v.id === 'string' && !Number.isNaN(Date.parse(v.ts));
const NO_META: AuditMeta = { requestId: null, ip: null };

export const penaltyView = (p: PenaltyRecord): PenaltyView => ({
  id: p.id,
  panditId: p.panditId,
  flagId: p.flagId,
  proposedBy: p.proposedBy,
  reason: p.reason,
  status: p.status,
  proposedStep: p.proposedStep,
  step: p.step,
  kind: p.kind,
  deductionPaise: p.deductionPaise,
  rulesVersion: p.rulesVersion,
  decidedBy: p.decidedBy,
  decidedAt: p.decidedAt?.toISOString() ?? null,
  decisionNote: p.decisionNote,
  appliedAt: p.appliedAt?.toISOString() ?? null,
  createdAt: p.createdAt.toISOString(),
});

/**
 * The penalty ladder (docs/PHASE9_CONTRACT.md 9c.4). An admin with `trust.review` proposes from a REVIEWED flag; a DIFFERENT
 * admin with `payouts.manage` approves or rejects (four-eyes: same person -> 403 SELF_APPROVAL, also a DB check).
 *
 * Approval is a compare-and-set `proposed -> approved` (with the audit row, one transaction) that fixes the ladder step from
 * the approved penalties of the last `penalty_window_days`. The effects then run through the OTHER modules' own transaction
 * boundaries, so they are not one DB transaction; each is idempotent and `applied_at` is set only after all ran:
 *   1. pandit status through PanditVerificationService (the verification state machine), skipped when already there;
 *   2. the deduction through DEDUCTION_PORT, idempotent on (penalty, penalty, id);
 *   3. a notification to the pandit, dedupeKey `penalty:<id>`.
 * A failed effect leaves `applied_at` null and `reconcile()` (hourly job) retries it; nothing is rolled back.
 * Two simultaneous approvals for one pandit could take the same step (the lock is per penalty): accepted, rare.
 */
@Injectable()
export class PenaltyService {
  private readonly logger = new Logger('Penalties');
  private readonly clock: Clock;

  constructor(
    @Inject(TRUST_OPS_REPOSITORY) private readonly repo: TrustOpsRepository,
    @Inject(TRUST_REPOSITORY) private readonly flags: TrustRepository,
    @Inject(PANDITS_REPOSITORY) private readonly pandits: PanditsRepository,
    private readonly verification: PanditVerificationService,
    @Optional() @Inject(DEDUCTION_PORT) private readonly deductions?: DeductionPort,
    @Optional() private readonly notifications?: NotificationsService,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {
    this.clock = clock ?? systemClock;
  }

  /**
   * The injected port, else a lazy lookup anywhere in the app (so the payouts module need not be imported here and
   * module order does not matter). Null when 9b is not part of this build.
   */
  private deductionPort(): DeductionPort | null {
    if (this.deductions) return this.deductions;
    try {
      return this.moduleRef?.get<DeductionPort>(DEDUCTION_PORT, { strict: false }) ?? null;
    } catch {
      return null;
    }
  }

  async propose(actor: AuthUser, flagId: string, body: ProposePenaltyBody, meta: AuditMeta): Promise<PenaltyView> {
    const flag = await this.flags.find(flagId);
    if (!flag) throw flagNotFound();
    if (flag.status !== 'reviewed') throw flagNotReviewed();
    const panditId = flag.subjectPanditId ?? (await this.pandits.findByUserId(flag.userId))?.id ?? null;
    if (!panditId) throw flagNotAboutPandit();

    const now = this.clock();
    const rules = await this.repo.activeRules();
    const prior = await this.repo.countApprovedSince(panditId, new Date(now.getTime() - rules.penaltyWindowDays * DAY_MS));
    const res = await this.repo.createPenalty(
      { panditId, flagId, proposedBy: actor.id, reason: body.reason, proposedStep: ladderStep(prior), createdAt: now },
      (_b, after) => ({
        action: 'trust.penalty.propose',
        targetType: 'penalty',
        targetId: after?.id ?? '',
        requestId: meta.requestId,
        ip: meta.ip,
        before: null,
        after: after && { panditId, flagId, proposedStep: after.proposedStep },
      }),
    );
    if (!res.ok) throw penaltyExists();
    return penaltyView(res.value);
  }

  async decide(actor: AuthUser, id: string, body: DecidePenaltyBody, meta: AuditMeta): Promise<PenaltyView> {
    const existing = await this.repo.findPenalty(id);
    if (!existing) throw penaltyNotFound();
    if (existing.proposedBy === actor.id) throw selfApproval();

    const now = this.clock();
    let decision;
    if (body.decision === 'approve') {
      const rules = await this.repo.activeRules();
      const prior = await this.repo.countApprovedSince(
        existing.panditId,
        new Date(now.getTime() - rules.penaltyWindowDays * DAY_MS),
      );
      const plan = ladderPlan(ladderStep(prior), rules);
      decision = {
        approve: true as const,
        by: actor.id,
        note: body.note ?? null,
        at: now,
        step: plan.step,
        kind: plan.kind,
        deductionPaise: plan.deductionPaise,
        rulesVersion: rules.version,
      };
    } else {
      decision = { approve: false as const, by: actor.id, note: body.note ?? null, at: now };
    }
    const res = await this.repo.decidePenalty(id, decision, (before, after) => ({
      action: body.decision === 'approve' ? 'trust.penalty.approve' : 'trust.penalty.reject',
      targetType: 'penalty',
      targetId: id,
      requestId: meta.requestId,
      ip: meta.ip,
      before: before && { status: before.status },
      after: after && { status: after.status, step: after.step, kind: after.kind, deductionPaise: after.deductionPaise },
    }));
    if (!res.ok) {
      if (res.reason === 'self_approval') throw selfApproval();
      throw res.reason === 'not_found' ? penaltyNotFound() : penaltyNotProposed();
    }
    if (res.value.status === 'approved') await this.applyEffects(res.value, actor, meta);
    return penaltyView((await this.repo.findPenalty(id)) ?? res.value);
  }

  /** Runs every effect of an approved penalty; swallows (and reports) a failure so the approval itself stands. */
  private async applyEffects(p: PenaltyRecord, actor: AuthUser | null, meta: AuditMeta): Promise<boolean> {
    try {
      const pandit = await this.pandits.findById(p.panditId);
      if (!pandit) throw panditNotFound();
      const by = actor ?? systemActor(p.decidedBy!);
      const note = `Penalty ${p.id}: ${p.reason}`.slice(0, 500);

      if (p.kind === 'suspension' && pandit.status === 'approved') {
        await this.verification.adminTransition(by, p.panditId, { action: 'suspend', note }, meta);
      } else if (p.kind === 'deactivation' && (pandit.status === 'approved' || pandit.status === 'suspended')) {
        await this.verification.adminTransition(by, p.panditId, { action: 'deactivate', note }, meta);
      }

      if ((p.deductionPaise ?? 0) > 0) {
        const port = this.deductionPort();
        if (!port) {
          this.logger.warn(`penalty ${p.id}: DEDUCTION_PORT not wired, deduction deferred to the reconcile job`);
          return false;
        }
        await port.createDeduction({
          panditId: p.panditId,
          amountPaise: p.deductionPaise!,
          reason: 'penalty',
          refType: 'penalty',
          refId: p.id,
        });
      }

      await this.notifications
        ?.notify(
          pandit.userId,
          'pandit_penalty',
          { penaltyId: p.id, kind: p.kind!, deductionPaise: p.deductionPaise ?? 0 },
          { dedupeKey: `penalty:${p.id}` },
        )
        .catch((err: unknown) => {
          // A notification must not keep the penalty "unapplied": the in-app list shows it regardless.
          this.logger.warn(`pandit_penalty notification failed: ${(err as Error).message}`);
          Sentry.captureException(err);
        });
      await this.repo.markApplied(p.id, this.clock());
      return true;
    } catch (err) {
      this.logger.error(`penalty ${p.id} effects failed (will retry): ${(err as Error).message}`);
      Sentry.captureException(err);
      return false;
    }
  }

  /** Hourly: retries approved penalties whose effects did not all run. */
  async reconcile(limit = 50): Promise<number> {
    let done = 0;
    for (const p of await this.repo.listUnapplied(limit)) {
      if (await this.applyEffects(p, null, NO_META)) done++;
    }
    return done;
  }

  async list(q: PenaltyListQuery): Promise<Page<PenaltyView>> {
    const page = parsePageQuery<{ ts: string; id: string }>(q, { defaultLimit: 20, maxLimit: 50, validate: isCursor });
    const rows = await this.repo.listPenalties({
      status: q.status,
      panditId: q.pandit,
      after: page.after ? { ts: new Date(page.after.ts), id: page.after.id } : undefined,
      limit: page.fetchLimit,
    });
    const built = buildPage(rows, page.limit, (r) => ({ ts: r.createdAt.toISOString(), id: r.id }));
    return { items: built.items.map(penaltyView), nextCursor: built.nextCursor };
  }

  async get(id: string): Promise<PenaltyView> {
    const p = await this.repo.findPenalty(id);
    if (!p) throw penaltyNotFound();
    return penaltyView(p);
  }

  /** `GET /pandit/penalties`: the pandit's own approved penalties with the reason text. */
  async forPandit(userId: string, q: PanditPenaltyListQuery): Promise<Page<PanditPenaltyView>> {
    const pandit = await this.pandits.findByUserId(userId);
    if (!pandit) throw panditNotFound();
    const page = parsePageQuery<{ ts: string; id: string }>(q, { defaultLimit: 20, maxLimit: 50, validate: isCursor });
    const rows = await this.repo.listApprovedForPandit(
      pandit.id,
      page.fetchLimit,
      page.after ? { ts: new Date(page.after.ts), id: page.after.id } : undefined,
    );
    const built = buildPage(rows, page.limit, (r) => ({ ts: r.decidedAt!.toISOString(), id: r.id }));
    return {
      items: built.items.map((p) => ({
        id: p.id,
        kind: p.kind!,
        step: p.step!,
        reason: p.reason,
        deductionPaise: p.deductionPaise ?? 0,
        decidedAt: p.decidedAt!.toISOString(),
      })),
      nextCursor: built.nextCursor,
    };
  }
}

/** Re-acting on behalf of the approver in the reconcile job. */
const systemActor = (id: string): AuthUser => ({
  id,
  firebaseUid: 'system',
  roles: ['admin'],
  permissions: [],
  phoneVerified: true,
  mustChangePassword: false,
});
