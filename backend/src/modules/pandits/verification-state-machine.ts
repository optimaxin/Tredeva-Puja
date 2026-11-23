import type { PanditStatus } from '../../db/schema/pandit-enums.js';

/** Every way a pandit's verification status can change. See docs/PHASE3_CONTRACT.md. */
export const PANDIT_ACTIONS = [
  'submit',
  'request_changes',
  'schedule_interview',
  'pass_interview',
  'approve',
  'reject',
  'reopen',
  'suspend',
  'reinstate',
  'deactivate',
] as const;
export type PanditAction = (typeof PANDIT_ACTIONS)[number];

/** Who may perform an action. `pandit` = the applicant themselves. */
export type ActionActor = 'pandit' | 'admin';

interface Transition {
  from: readonly PanditStatus[];
  /** Target status. `schedule_interview` re-scheduling keeps the status (see `isReschedule`). */
  to: PanditStatus;
  actor: ActionActor;
  /** A note is mandatory (reject, suspend, deactivate, request_changes, reopen). */
  noteRequired: boolean;
}

export const TRANSITIONS: Readonly<Record<PanditAction, Transition>> = {
  submit: { from: ['pending'], to: 'documents_submitted', actor: 'pandit', noteRequired: false },
  request_changes: {
    from: ['documents_submitted'],
    to: 'pending',
    actor: 'admin',
    noteRequired: true,
  },
  // `interview_scheduled -> interview_scheduled` is a re-schedule: allowed, status unchanged.
  schedule_interview: {
    from: ['documents_submitted', 'interview_scheduled'],
    to: 'interview_scheduled',
    actor: 'admin',
    noteRequired: false,
  },
  pass_interview: {
    from: ['interview_scheduled'],
    to: 'trial_puja',
    actor: 'admin',
    noteRequired: false,
  },
  approve: { from: ['trial_puja'], to: 'approved', actor: 'admin', noteRequired: false },
  reject: {
    from: ['documents_submitted', 'interview_scheduled', 'trial_puja'],
    to: 'rejected',
    actor: 'admin',
    noteRequired: true,
  },
  reopen: { from: ['rejected'], to: 'pending', actor: 'admin', noteRequired: true },
  suspend: { from: ['approved'], to: 'suspended', actor: 'admin', noteRequired: true },
  reinstate: { from: ['suspended'], to: 'approved', actor: 'admin', noteRequired: false },
  deactivate: {
    from: ['approved', 'suspended'],
    to: 'deactivated',
    actor: 'admin',
    noteRequired: true,
  },
};

export class InvalidTransitionError extends Error {
  constructor(
    readonly from: PanditStatus,
    readonly action: PanditAction,
  ) {
    super(`Cannot ${action} a pandit whose status is ${from}`);
    this.name = 'InvalidTransitionError';
  }
}

export interface TransitionPlan {
  action: PanditAction;
  from: PanditStatus;
  to: PanditStatus;
  /** True for a schedule_interview that does not change the status. */
  isReschedule: boolean;
  noteRequired: boolean;
  actor: ActionActor;
  /** Side effects the service must apply in the SAME transaction as the status change. */
  effects: {
    grantPanditRole: boolean;
    revokePanditRole: boolean;
    forceOffline: boolean;
    setApprovedAt: boolean;
    setSubmittedAt: boolean;
    /** Requires training + policies + bank checks before applying. */
    checkApprovalPrerequisites: boolean;
    /** Requires application completeness before applying. */
    checkCompleteness: boolean;
  };
}

export function isPanditAction(value: string): value is PanditAction {
  return (PANDIT_ACTIONS as readonly string[]).includes(value);
}

/** The pure decision: is `action` legal from `from`, and what must happen. Throws InvalidTransitionError. */
export function planTransition(from: PanditStatus, action: PanditAction): TransitionPlan {
  const t = TRANSITIONS[action];
  if (!t.from.includes(from)) throw new InvalidTransitionError(from, action);
  const to = t.to;
  return {
    action,
    from,
    to,
    isReschedule: action === 'schedule_interview' && from === 'interview_scheduled',
    noteRequired: t.noteRequired,
    actor: t.actor,
    effects: {
      grantPanditRole: to === 'approved',
      revokePanditRole: to === 'suspended' || to === 'deactivated' || to === 'rejected',
      forceOffline: to !== 'approved',
      setApprovedAt: action === 'approve',
      setSubmittedAt: action === 'submit',
      checkApprovalPrerequisites: action === 'approve',
      checkCompleteness: action === 'submit',
    },
  };
}

/** Actions currently available from a status (drives the admin action panel). */
export function availableActions(from: PanditStatus, actor: ActionActor): PanditAction[] {
  return PANDIT_ACTIONS.filter((a) => {
    const t = TRANSITIONS[a];
    return t.actor === actor && t.from.includes(from);
  });
}

/** Statuses in which the applicant may edit the application. */
export function isApplicationEditable(status: PanditStatus): boolean {
  return status === 'pending';
}

/** After approval a small set of fields stays editable. */
export function isPostApprovalEditable(status: PanditStatus): boolean {
  return status === 'approved' || status === 'suspended';
}
