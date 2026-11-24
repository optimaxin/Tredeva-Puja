import { Inject, Injectable } from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types.js';
import type { AuditMeta } from '../admin/audit/audit-context.js';
import {
  applicationIncomplete,
  applicationNotFound,
  invalidTransition,
  stateChanged,
  validationError,
} from '../pandits/errors.js';
import { buildHiringChecklist } from './checklist.js';
import { duplicateApplication } from './errors.js';
import {
  HIRING_TRANSITIONS,
  InvalidHiringTransitionError,
  planHiringTransition,
  type HiringAction,
} from './hiring-state-machine.js';
import {
  DuplicateHiringIdentityError,
  HIRING_REPOSITORY,
  type HiringInterviewChange,
  type HiringInterviewClose,
  type HiringRepository,
} from './repositories/hiring.repository.js';
import type { HiringRecord } from './repositories/records.js';

export interface HiringTransitionRequest {
  action: Exclude<HiringAction, 'submit' | 'create_account'>;
  note?: string;
  scheduledAt?: string;
  meetUrl?: string;
}

/** Notes shown to the applicant as the latest review note. */
const SHOWS_NOTE: readonly HiringAction[] = ['request_changes', 'reject', 'reopen'];
const CLEARS_NOTE: readonly HiringAction[] = ['submit'];

/**
 * THE single place a hiring application's status changes (applicant submit and every admin action).
 * Legality comes from the pure state machine; the change, its status event, the interview change and
 * the admin audit row commit in one repository transaction. Account creation is a transition too
 * but lives in HiringAccountService because it also creates the Firebase user.
 */
@Injectable()
export class HiringWorkflowService {
  constructor(@Inject(HIRING_REPOSITORY) private readonly hiring: HiringRepository) {}

  /** The applicant submits their own application (draft | changes_requested -> submitted). */
  async submit(applicationId: string): Promise<HiringRecord> {
    const record = await this.hiring.findById(applicationId);
    if (!record) throw applicationNotFound();
    let plan;
    try {
      plan = planHiringTransition(record.status, 'submit');
    } catch (err) {
      if (err instanceof InvalidHiringTransitionError)
        throw invalidTransition(err.from, err.action);
      throw err;
    }
    const docs = await this.hiring.listDocuments(record.id);
    const checklist = buildHiringChecklist(record, docs);
    if (!checklist.complete) throw applicationIncomplete(checklist.missing);
    return this.apply(record, plan, {
      actorUserId: null,
      note: null,
      request: { action: 'submit' },
    });
  }

  /** An admin acts on any application. `meta` carries request id and ip into the audit row. */
  async adminTransition(
    actor: AuthUser,
    applicationId: string,
    request: HiringTransitionRequest,
    meta: AuditMeta,
  ): Promise<HiringRecord> {
    const record = await this.hiring.findById(applicationId);
    if (!record) throw applicationNotFound();

    // Input problems are 400s and come before state conflicts (409).
    const note = request.note?.trim() || null;
    if (HIRING_TRANSITIONS[request.action].noteRequired && !note) {
      throw validationError('note', 'a note is required for this action');
    }
    let plan;
    try {
      plan = planHiringTransition(record.status, request.action);
    } catch (err) {
      if (err instanceof InvalidHiringTransitionError)
        throw invalidTransition(err.from, err.action);
      throw err;
    }
    let interview: HiringInterviewChange | HiringInterviewClose | undefined;
    if (request.action === 'schedule_interview') {
      const when = request.scheduledAt ? new Date(request.scheduledAt) : null;
      if (!when || Number.isNaN(when.getTime())) {
        throw validationError('scheduledAt', 'a valid interview time is required');
      }
      if (when.getTime() <= Date.now()) {
        throw validationError('scheduledAt', 'must be in the future');
      }
      if (!request.meetUrl?.startsWith('https://')) {
        throw validationError('meetUrl', 'an https meeting link is required');
      }
      interview = { kind: 'schedule', scheduledAt: when, meetUrl: request.meetUrl, note };
    }
    return this.apply(record, plan, {
      actorUserId: actor.id,
      note,
      request,
      interview,
      meta,
    });
  }

  private async apply(
    record: HiringRecord,
    plan: ReturnType<typeof planHiringTransition>,
    ctx: {
      actorUserId: string | null;
      note: string | null;
      request: { action: HiringAction; scheduledAt?: string };
      interview?: HiringInterviewChange | HiringInterviewClose;
      meta?: AuditMeta;
    },
  ): Promise<HiringRecord> {
    const closeOutcome = plan.effects.closeInterview;
    const interview =
      ctx.interview ??
      (closeOutcome
        ? ({ kind: 'close', outcome: closeOutcome, note: ctx.note } as const)
        : undefined);
    const reviewNote = SHOWS_NOTE.includes(plan.action)
      ? ctx.note
      : CLEARS_NOTE.includes(plan.action)
        ? null
        : undefined;
    let result;
    try {
      result = await this.hiring.transition({
        applicationId: record.id,
        action: plan.action,
        from: plan.from,
        to: plan.to,
        effects: plan.effects,
        actorUserId: ctx.actorUserId,
        note: ctx.note,
        reviewNote,
        interview,
        audit: ctx.meta
          ? {
              action: `hiring.${plan.action}`,
              targetType: 'hiring_application',
              targetId: record.id,
              requestId: ctx.meta.requestId,
              ip: ctx.meta.ip,
              before: { status: plan.from },
              // Free-text notes stay out of the audit log (they live in hiring_status_events).
              after: {
                status: plan.to,
                action: plan.action,
                hasNote: ctx.note !== null,
                ...(ctx.request.scheduledAt && { scheduledAt: ctx.request.scheduledAt }),
              },
            }
          : undefined,
      });
    } catch (err) {
      if (err instanceof DuplicateHiringIdentityError) throw duplicateApplication();
      throw err;
    }
    if (!result.ok) {
      throw result.reason === 'not_found' ? applicationNotFound() : stateChanged();
    }
    return result.record;
  }
}
