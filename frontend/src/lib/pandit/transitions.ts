import type { PanditStatus } from "@/lib/pandit-constants";

/**
 * Client mirror of backend/src/modules/pandits/verification-state-machine.ts (the contract's
 * table). UX only: it decides which buttons the admin sees; the API re-checks every transition.
 */
export const PANDIT_ACTIONS = [
  "request_changes",
  "schedule_interview",
  "pass_interview",
  "approve",
  "reject",
  "reopen",
  "suspend",
  "reinstate",
  "deactivate",
] as const;
export type PanditAction = (typeof PANDIT_ACTIONS)[number];

const FROM: Record<PanditAction, readonly PanditStatus[]> = {
  request_changes: ["documents_submitted"],
  schedule_interview: ["documents_submitted", "interview_scheduled"],
  pass_interview: ["interview_scheduled"],
  approve: ["trial_puja"],
  reject: ["documents_submitted", "interview_scheduled", "trial_puja"],
  reopen: ["rejected"],
  suspend: ["approved"],
  reinstate: ["suspended"],
  deactivate: ["approved", "suspended"],
};

/** Actions that cannot go ahead without a note (contract). */
export const NOTE_REQUIRED: ReadonlySet<PanditAction> = new Set([
  "request_changes",
  "reject",
  "reopen",
  "suspend",
  "deactivate",
]);

/** Actions that end or reverse an application: shown as a warning style. */
export const DESTRUCTIVE: ReadonlySet<PanditAction> = new Set([
  "reject",
  "suspend",
  "deactivate",
]);

export const NOTE_MAX = 1000;

/** Admin actions available from a status, in display order. */
export function adminActionsFor(status: PanditStatus): PanditAction[] {
  return PANDIT_ACTIONS.filter((a) => FROM[a].includes(status));
}

export interface TransitionFormValues {
  note: string;
  /** `datetime-local` value (local wall clock), schedule_interview only. */
  scheduledAt: string;
  meetUrl: string;
}

export type TransitionErrors = Partial<
  Record<"note" | "scheduledAt" | "meetUrl", "required" | "tooLong" | "invalid" | "past">
>;

/** Validates the action panel form. `now` is injectable for tests. */
export function validateTransition(
  action: PanditAction,
  values: TransitionFormValues,
  now: Date = new Date(),
): TransitionErrors {
  const errors: TransitionErrors = {};
  const note = values.note.trim();
  if (NOTE_REQUIRED.has(action) && note === "") errors.note = "required";
  else if (note.length > NOTE_MAX) errors.note = "tooLong";

  if (action === "schedule_interview") {
    const when = new Date(values.scheduledAt);
    if (values.scheduledAt === "" || Number.isNaN(when.getTime())) {
      errors.scheduledAt = values.scheduledAt === "" ? "required" : "invalid";
    } else if (when.getTime() <= now.getTime()) {
      errors.scheduledAt = "past";
    }
    const url = values.meetUrl.trim();
    if (url === "") errors.meetUrl = "required";
    else if (!isHttpsUrl(url)) errors.meetUrl = "invalid";
  }
  return errors;
}

export function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

/** Body for POST /admin/pandits/:id/transitions. Assumes validateTransition returned no errors. */
export function buildTransitionInput(action: PanditAction, values: TransitionFormValues) {
  const note = values.note.trim();
  return {
    action,
    ...(note ? { note } : {}),
    ...(action === "schedule_interview"
      ? {
          scheduledAt: new Date(values.scheduledAt).toISOString(),
          meetUrl: values.meetUrl.trim(),
        }
      : {}),
  };
}
