import type { HiringStatus } from '../../db/schema/hiring-enums.js';

/**
 * Status machine of a public hiring application (docs/PHASE3_CONTRACT.md, addendum 2). It only covers
 * the intake and early screening; the pandit verification state machine is separate and unchanged.
 * `create_account` is a transition too (passed -> account_created) but it has its own endpoint because
 * it also creates the Firebase user, the user row and the pandit profile.
 */
export const HIRING_ACTIONS = [
  'submit',
  'request_changes',
  'schedule_interview',
  'pass',
  'reject',
  'reopen',
  'create_account',
] as const;
export type HiringAction = (typeof HIRING_ACTIONS)[number];

/** Actions an admin may request through POST /admin/hiring/:id/transitions. */
export const ADMIN_TRANSITION_ACTIONS = [
  'request_changes',
  'schedule_interview',
  'pass',
  'reject',
  'reopen',
] as const satisfies readonly HiringAction[];

export type HiringActor = 'applicant' | 'admin';

interface Transition {
  from: readonly HiringStatus[];
  to: HiringStatus;
  actor: HiringActor;
  noteRequired: boolean;
}

export const HIRING_TRANSITIONS: Readonly<Record<HiringAction, Transition>> = {
  submit: {
    from: ['draft', 'changes_requested'],
    to: 'submitted',
    actor: 'applicant',
    noteRequired: false,
  },
  request_changes: {
    from: ['submitted'],
    to: 'changes_requested',
    actor: 'admin',
    noteRequired: true,
  },
  // interview_scheduled -> interview_scheduled is a re-schedule: allowed, status unchanged.
  schedule_interview: {
    from: ['submitted', 'interview_scheduled'],
    to: 'interview_scheduled',
    actor: 'admin',
    noteRequired: false,
  },
  pass: { from: ['interview_scheduled'], to: 'passed', actor: 'admin', noteRequired: false },
  reject: {
    from: ['submitted', 'interview_scheduled', 'passed'],
    to: 'rejected',
    actor: 'admin',
    noteRequired: true,
  },
  reopen: { from: ['rejected'], to: 'submitted', actor: 'admin', noteRequired: true },
  create_account: {
    from: ['passed'],
    to: 'account_created',
    actor: 'admin',
    noteRequired: false,
  },
};

export class InvalidHiringTransitionError extends Error {
  constructor(
    readonly from: HiringStatus,
    readonly action: HiringAction,
  ) {
    super(`Cannot ${action} an application whose status is ${from}`);
    this.name = 'InvalidHiringTransitionError';
  }
}

export interface HiringTransitionPlan {
  action: HiringAction;
  from: HiringStatus;
  to: HiringStatus;
  isReschedule: boolean;
  actor: HiringActor;
  noteRequired: boolean;
  effects: {
    setSubmittedAt: boolean;
    checkCompleteness: boolean;
    /** The open interview is closed with this outcome (when one is open). */
    closeInterview: 'passed' | 'failed' | null;
  };
}

export function isHiringAction(value: string): value is HiringAction {
  return (HIRING_ACTIONS as readonly string[]).includes(value);
}

/** The pure decision: legal or InvalidHiringTransitionError. */
export function planHiringTransition(
  from: HiringStatus,
  action: HiringAction,
): HiringTransitionPlan {
  const t = HIRING_TRANSITIONS[action];
  if (!t.from.includes(from)) throw new InvalidHiringTransitionError(from, action);
  return {
    action,
    from,
    to: t.to,
    isReschedule: action === 'schedule_interview' && from === 'interview_scheduled',
    actor: t.actor,
    noteRequired: t.noteRequired,
    effects: {
      setSubmittedAt: action === 'submit',
      checkCompleteness: action === 'submit',
      closeInterview: action === 'pass' ? 'passed' : action === 'reject' ? 'failed' : null,
    },
  };
}

export function availableHiringActions(from: HiringStatus, actor: HiringActor): HiringAction[] {
  return HIRING_ACTIONS.filter((a) => {
    const t = HIRING_TRANSITIONS[a];
    return t.actor === actor && t.from.includes(from);
  });
}

/** The applicant may edit and upload only in these statuses. */
export function isHiringEditable(status: HiringStatus): boolean {
  return status === 'draft' || status === 'changes_requested';
}
