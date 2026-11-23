import { Inject, Injectable, Logger } from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types.js';
import { ClaimsService } from '../auth/claims.service.js';
import type { AuditMeta } from '../admin/audit/audit-context.js';
import { buildChecklist } from './checklist.js';
import {
  applicationIncomplete,
  applicationNotFound,
  approvalPrerequisitesUnmet,
  invalidTransition,
  stateChanged,
  validationError,
} from './errors.js';
import { computePrerequisites, type Prerequisites } from './prerequisites.js';
import {
  PANDITS_REPOSITORY,
  type InterviewChange,
  type InterviewClose,
  type PanditsRepository,
} from './repositories/pandits.repository.js';
import type { PanditRecord } from './repositories/records.js';
import {
  TRAINING_REPOSITORY,
  type TrainingRepository,
} from './repositories/training.repository.js';
import {
  InvalidTransitionError,
  planTransition,
  TRANSITIONS,
  type PanditAction,
} from './verification-state-machine.js';

export interface TransitionRequest {
  action: PanditAction;
  note?: string;
  scheduledAt?: string;
  meetUrl?: string;
}

/** Statuses whose note is shown to the pandit as the "latest review note". */
const SHOWS_NOTE: readonly PanditAction[] = ['request_changes', 'reject', 'reopen'];
const CLEARS_NOTE: readonly PanditAction[] = ['submit', 'approve', 'reinstate'];

/**
 * THE single place a pandit's verification status changes (pandit submit and every admin action).
 * Legality comes from the pure state machine; the change, its status event, the role grant/revoke
 * and the admin audit row commit in one repository transaction.
 */
@Injectable()
export class PanditVerificationService {
  private readonly logger = new Logger(PanditVerificationService.name);

  constructor(
    @Inject(PANDITS_REPOSITORY) private readonly pandits: PanditsRepository,
    @Inject(TRAINING_REPOSITORY) private readonly training: TrainingRepository,
    private readonly claims: ClaimsService,
  ) {}

  async prerequisites(p: PanditRecord): Promise<Prerequisites> {
    const [modules, progress, policies, acks] = await Promise.all([
      this.training.listModules(),
      this.training.progressFor(p.id),
      this.training.listLatestPolicies(),
      this.training.acks(p.id),
    ]);
    return computePrerequisites({ modules, progress, policies, acks });
  }

  /** The applicant submits their own application (pending -> documents_submitted). */
  submit(userId: string): Promise<PanditRecord> {
    return this.run({ kind: 'pandit', userId }, { action: 'submit' });
  }

  /** An admin acts on any application. `meta` carries request id and ip into the audit row. */
  adminTransition(
    actor: AuthUser,
    panditId: string,
    request: TransitionRequest,
    meta: AuditMeta,
  ): Promise<PanditRecord> {
    return this.run({ kind: 'admin', actor, panditId, meta }, request);
  }

  private async run(
    who:
      | { kind: 'pandit'; userId: string }
      | { kind: 'admin'; actor: AuthUser; panditId: string; meta: AuditMeta },
    request: TransitionRequest,
  ): Promise<PanditRecord> {
    const record =
      who.kind === 'pandit'
        ? await this.pandits.findByUserId(who.userId)
        : await this.pandits.findById(who.panditId);
    if (!record) throw applicationNotFound();

    // Input problems are 400s and come before state conflicts (409).
    const note = request.note?.trim() || null;
    if (TRANSITIONS[request.action].noteRequired && !note) {
      throw validationError('note', 'a note is required for this action');
    }

    let plan;
    try {
      plan = planTransition(record.status, request.action);
    } catch (err) {
      if (err instanceof InvalidTransitionError) throw invalidTransition(err.from, err.action);
      throw err;
    }
    // The actor must be the one the machine allows (an admin cannot submit for the pandit).
    if ((who.kind === 'pandit') !== (plan.actor === 'pandit')) {
      throw invalidTransition(record.status, request.action);
    }
    if (plan.effects.checkCompleteness) {
      const [docs, bank] = await Promise.all([
        this.pandits.listDocuments(record.id),
        this.pandits.findBank(record.id),
      ]);
      const checklist = buildChecklist(record, docs, bank);
      if (!checklist.complete) throw applicationIncomplete(checklist.missing);
    }
    if (plan.effects.checkApprovalPrerequisites) {
      const pre = await this.prerequisites(record);
      const bank = await this.pandits.findBank(record.id);
      const missing = [...pre.missing];
      if (bank?.status === 'failed') missing.push('bank_failed');
      if (missing.length > 0) throw approvalPrerequisitesUnmet(missing);
    }

    let interview: InterviewChange | InterviewClose | undefined;
    if (request.action === 'schedule_interview') {
      const when = request.scheduledAt ? new Date(request.scheduledAt) : null;
      if (!when || Number.isNaN(when.getTime())) {
        throw validationError('scheduledAt', 'a valid interview time is required');
      }
      if (when.getTime() <= Date.now())
        throw validationError('scheduledAt', 'must be in the future');
      if (!request.meetUrl?.startsWith('https://')) {
        throw validationError('meetUrl', 'an https meeting link is required');
      }
      interview = { kind: 'schedule', scheduledAt: when, meetUrl: request.meetUrl, note };
    } else if (request.action === 'pass_interview') {
      interview = { kind: 'close', outcome: 'passed', note };
    } else if (request.action === 'reject') {
      interview = { kind: 'close', outcome: 'failed', note };
    }

    const reviewNote = SHOWS_NOTE.includes(request.action)
      ? note
      : CLEARS_NOTE.includes(request.action)
        ? null
        : undefined;

    const result = await this.pandits.transition({
      panditId: record.id,
      action: request.action,
      from: plan.from,
      to: plan.to,
      effects: plan.effects,
      actorUserId: who.kind === 'admin' ? who.actor.id : null,
      note,
      reviewNote,
      interview,
      audit:
        who.kind === 'admin'
          ? {
              action: `pandit.${request.action}`,
              targetType: 'pandit',
              targetId: record.id,
              requestId: who.meta.requestId,
              ip: who.meta.ip,
              before: { status: plan.from },
              // Free-text notes stay out of the audit log (they live in pandit_status_events):
              // the redactor cannot reliably strip PII from prose.
              after: {
                status: plan.to,
                action: request.action,
                hasNote: note !== null,
                ...(request.scheduledAt && { scheduledAt: request.scheduledAt }),
              },
            }
          : undefined,
    });
    if (!result.ok) {
      throw result.reason === 'not_found' ? applicationNotFound() : stateChanged();
    }
    if (result.roles) {
      // After the commit. Claims are only a UI hint (authorization re-reads the database), so a
      // Firebase outage must not turn a committed transition into an error: log and move on.
      try {
        await this.claims.mirror(result.firebaseUid, result.roles);
      } catch (err) {
        this.logger.error(
          { err, panditId: record.id },
          'Could not mirror role claims after transition',
        );
      }
    }
    return result.profile;
  }
}
