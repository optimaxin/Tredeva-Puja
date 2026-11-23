import type { HiringAction } from "@/lib/api/admin-hiring";
import type { HiringStatus } from "@/lib/api/hiring";
import type { HiringTransitionInput } from "@/lib/api/admin-hiring";
import { LIMITS } from "@/lib/pandit-constants";

export const HIRING_ACTIONS: readonly HiringAction[] = [
  "request_changes",
  "schedule_interview",
  "pass",
  "reject",
  "reopen",
];

/** Which actions are legal from which status (docs/PHASE3_CONTRACT.md addendum 2, decision 4). */
const FROM: Record<HiringAction, readonly HiringStatus[]> = {
  request_changes: ["submitted"],
  schedule_interview: ["submitted", "interview_scheduled"],
  pass: ["interview_scheduled"],
  reject: ["submitted", "interview_scheduled", "passed"],
  reopen: ["rejected"],
};

export const NOTE_REQUIRED: ReadonlySet<HiringAction> = new Set([
  "request_changes",
  "reject",
  "reopen",
]);
export const DESTRUCTIVE: ReadonlySet<HiringAction> = new Set(["reject"]);
export const NOTE_MAX = LIMITS.note;

export const hiringActionsFor = (status: HiringStatus): HiringAction[] =>
  HIRING_ACTIONS.filter((a) => FROM[a].includes(status));

export interface HiringTransitionValues {
  note: string;
  /** `datetime-local` value: "YYYY-MM-DDTHH:mm" in the admin's browser. */
  scheduledAt: string;
  meetUrl: string;
}

export type HiringTransitionErrors = Partial<
  Record<"note" | "scheduledAt" | "meetUrl", string>
>;

export function validateHiringTransition(
  action: HiringAction,
  v: HiringTransitionValues,
  now: Date = new Date(),
): HiringTransitionErrors {
  const e: HiringTransitionErrors = {};
  const note = v.note.trim();
  if (NOTE_REQUIRED.has(action) && !note) e.note = "required";
  else if (note.length > NOTE_MAX) e.note = "tooLong";
  if (action === "schedule_interview") {
    const at = new Date(v.scheduledAt);
    if (!v.scheduledAt || Number.isNaN(at.getTime())) e.scheduledAt = "required";
    else if (at.getTime() <= now.getTime()) e.scheduledAt = "past";
    try {
      if (new URL(v.meetUrl.trim()).protocol !== "https:") throw new Error("not https");
    } catch {
      e.meetUrl = "https";
    }
  }
  return e;
}

export function buildHiringTransition(
  action: HiringAction,
  v: HiringTransitionValues,
): HiringTransitionInput {
  const note = v.note.trim();
  return {
    action,
    ...(note ? { note } : {}),
    ...(action === "schedule_interview"
      ? { scheduledAt: new Date(v.scheduledAt).toISOString(), meetUrl: v.meetUrl.trim() }
      : {}),
  };
}
