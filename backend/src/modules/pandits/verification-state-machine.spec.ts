import { describe, expect, it } from 'vitest';
import { PANDIT_STATUSES, type PanditStatus } from '../../db/schema/pandit-enums.js';
import {
  availableActions,
  InvalidTransitionError,
  isApplicationEditable,
  PANDIT_ACTIONS,
  planTransition,
  TRANSITIONS,
  type PanditAction,
} from './verification-state-machine.js';

describe('verification state machine', () => {
  it('walks the happy path pending -> approved', () => {
    const steps: [PanditAction, PanditStatus][] = [
      ['submit', 'documents_submitted'],
      ['schedule_interview', 'interview_scheduled'],
      ['pass_interview', 'trial_puja'],
      ['approve', 'approved'],
    ];
    let status: PanditStatus = 'pending';
    for (const [action, expected] of steps) {
      const plan = planTransition(status, action);
      expect(plan.to).toBe(expected);
      status = plan.to;
    }
  });

  it('allows exactly the transitions in the table and rejects everything else', () => {
    for (const from of PANDIT_STATUSES) {
      for (const action of PANDIT_ACTIONS) {
        const legal = TRANSITIONS[action].from.includes(from);
        if (legal) {
          expect(planTransition(from, action).from).toBe(from);
        } else {
          expect(() => planTransition(from, action)).toThrow(InvalidTransitionError);
        }
      }
    }
  });

  it('deactivated is terminal', () => {
    for (const action of PANDIT_ACTIONS) {
      expect(() => planTransition('deactivated', action)).toThrow(InvalidTransitionError);
    }
    expect(availableActions('deactivated', 'admin')).toEqual([]);
  });

  it('cannot approve without the interview and trial stages', () => {
    for (const from of ['pending', 'documents_submitted', 'interview_scheduled'] as const) {
      expect(() => planTransition(from, 'approve')).toThrow(InvalidTransitionError);
    }
  });

  it('treats a second schedule_interview as a re-schedule that keeps the status', () => {
    const plan = planTransition('interview_scheduled', 'schedule_interview');
    expect(plan.isReschedule).toBe(true);
    expect(plan.to).toBe('interview_scheduled');
    expect(planTransition('documents_submitted', 'schedule_interview').isReschedule).toBe(false);
  });

  it('flags the role and online side effects', () => {
    expect(planTransition('trial_puja', 'approve').effects).toMatchObject({
      grantPanditRole: true,
      revokePanditRole: false,
      forceOffline: false,
      setApprovedAt: true,
      checkApprovalPrerequisites: true,
    });
    for (const [from, action] of [
      ['approved', 'suspend'],
      ['approved', 'deactivate'],
      ['trial_puja', 'reject'],
    ] as const) {
      const e = planTransition(from, action).effects;
      expect(e.revokePanditRole).toBe(true);
      expect(e.forceOffline).toBe(true);
    }
    // reinstate puts them back to approved but offline-by-choice: role is re-granted
    expect(planTransition('suspended', 'reinstate').effects.grantPanditRole).toBe(true);
    expect(planTransition('pending', 'submit').effects.checkCompleteness).toBe(true);
  });

  it('requires a note for the actions that need one', () => {
    const needsNote = PANDIT_ACTIONS.filter((a) => TRANSITIONS[a].noteRequired).sort();
    expect(needsNote).toEqual(
      ['deactivate', 'reject', 'reopen', 'request_changes', 'suspend'].sort(),
    );
  });

  it('only the pandit may submit; admins perform every other action', () => {
    expect(availableActions('pending', 'pandit')).toEqual(['submit']);
    expect(availableActions('pending', 'admin')).toEqual([]);
    expect(availableActions('documents_submitted', 'admin')).toEqual([
      'request_changes',
      'schedule_interview',
      'reject',
    ]);
    expect(availableActions('approved', 'admin')).toEqual(['suspend', 'deactivate']);
  });

  it('the application is only editable while pending', () => {
    for (const s of PANDIT_STATUSES) {
      expect(isApplicationEditable(s)).toBe(s === 'pending');
    }
  });
});
