import { describe, expect, it } from 'vitest';
import { HIRING_STATUSES, type HiringStatus } from '../../db/schema/hiring-enums.js';
import {
  ADMIN_TRANSITION_ACTIONS,
  availableHiringActions,
  HIRING_ACTIONS,
  HIRING_TRANSITIONS,
  InvalidHiringTransitionError,
  isHiringEditable,
  planHiringTransition,
  type HiringAction,
} from './hiring-state-machine.js';

describe('hiring state machine', () => {
  it('walks the happy path draft -> account_created', () => {
    const steps: [HiringAction, HiringStatus][] = [
      ['submit', 'submitted'],
      ['schedule_interview', 'interview_scheduled'],
      ['pass', 'passed'],
      ['create_account', 'account_created'],
    ];
    let status: HiringStatus = 'draft';
    for (const [action, expected] of steps) {
      const plan = planHiringTransition(status, action);
      expect(plan.to).toBe(expected);
      status = plan.to;
    }
  });

  it('allows exactly the transitions in the table and rejects everything else', () => {
    for (const from of HIRING_STATUSES) {
      for (const action of HIRING_ACTIONS) {
        const legal = HIRING_TRANSITIONS[action].from.includes(from);
        if (legal) expect(planHiringTransition(from, action).from).toBe(from);
        else {
          expect(() => planHiringTransition(from, action)).toThrow(InvalidHiringTransitionError);
        }
      }
    }
  });

  it('account_created is terminal', () => {
    for (const action of HIRING_ACTIONS) {
      expect(() => planHiringTransition('account_created', action)).toThrow(
        InvalidHiringTransitionError,
      );
    }
    expect(availableHiringActions('account_created', 'admin')).toEqual([]);
    expect(availableHiringActions('account_created', 'applicant')).toEqual([]);
  });

  it('a draft can only be submitted (not reviewed) and the applicant cannot skip review', () => {
    expect(availableHiringActions('draft', 'admin')).toEqual([]);
    expect(availableHiringActions('draft', 'applicant')).toEqual(['submit']);
    for (const a of ['pass', 'create_account', 'schedule_interview', 'reject'] as const) {
      expect(() => planHiringTransition('draft', a)).toThrow(InvalidHiringTransitionError);
    }
  });

  it('cannot pass without the interview, nor create an account before passing', () => {
    expect(() => planHiringTransition('submitted', 'pass')).toThrow(InvalidHiringTransitionError);
    for (const from of ['submitted', 'interview_scheduled', 'rejected'] as const) {
      expect(() => planHiringTransition(from, 'create_account')).toThrow(
        InvalidHiringTransitionError,
      );
    }
  });

  it('a second schedule_interview is a re-schedule that keeps the status', () => {
    const plan = planHiringTransition('interview_scheduled', 'schedule_interview');
    expect(plan.isReschedule).toBe(true);
    expect(plan.to).toBe('interview_scheduled');
    expect(planHiringTransition('submitted', 'schedule_interview').isReschedule).toBe(false);
  });

  it('submit needs the completeness check and stamps submittedAt; pass/reject close the interview', () => {
    expect(planHiringTransition('draft', 'submit').effects).toMatchObject({
      checkCompleteness: true,
      setSubmittedAt: true,
    });
    expect(planHiringTransition('changes_requested', 'submit').effects.checkCompleteness).toBe(
      true,
    );
    expect(planHiringTransition('interview_scheduled', 'pass').effects.closeInterview).toBe(
      'passed',
    );
    expect(planHiringTransition('interview_scheduled', 'reject').effects.closeInterview).toBe(
      'failed',
    );
    expect(planHiringTransition('submitted', 'request_changes').effects.closeInterview).toBeNull();
  });

  it('requires a note for request_changes, reject and reopen only', () => {
    const needs = HIRING_ACTIONS.filter((a) => HIRING_TRANSITIONS[a].noteRequired).sort();
    expect(needs).toEqual(['reject', 'reopen', 'request_changes']);
  });

  it('a rejected application can only be reopened, back to submitted', () => {
    expect(availableHiringActions('rejected', 'admin')).toEqual(['reopen']);
    expect(planHiringTransition('rejected', 'reopen').to).toBe('submitted');
  });

  it('the applicant only submits; admin transitions never include submit or create_account', () => {
    expect(ADMIN_TRANSITION_ACTIONS).not.toContain('submit');
    expect(ADMIN_TRANSITION_ACTIONS).not.toContain('create_account');
    for (const a of HIRING_ACTIONS) {
      expect(HIRING_TRANSITIONS[a].actor === 'applicant').toBe(a === 'submit');
    }
  });

  it('is editable only in draft and changes_requested', () => {
    for (const s of HIRING_STATUSES) {
      expect(isHiringEditable(s)).toBe(s === 'draft' || s === 'changes_requested');
    }
  });
});
