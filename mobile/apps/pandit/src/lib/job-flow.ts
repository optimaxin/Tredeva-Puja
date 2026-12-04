/** Job lifecycle helpers: which single big button to show, and when location is shared. Pure. */

export type JobAction = "depart" | "arrive" | "start" | "complete";

export interface JobFlags {
  canDepart: boolean;
  canArrive: boolean;
  canStart: boolean;
  canComplete: boolean;
}

/** The one action the pandit should take next, from the server's own `can*` flags (never inferred client side). */
export function nextAction(j: JobFlags): JobAction | null {
  if (j.canComplete) return "complete";
  if (j.canStart) return "start";
  if (j.canArrive) return "arrive";
  if (j.canDepart) return "depart";
  return null;
}

export const isOtpValid = (v: string): boolean => /^\d{4}$/.test(v);

/** Digits only, at most four, so a paste of "12 34" works. */
export const sanitizeOtp = (v: string): string => v.replace(/\D/g, "").slice(0, 4);

export interface OtpState {
  locked: boolean;
  attemptsLeft: number;
}

/** Which message key to show for a failed start. */
export function otpErrorKey(code: string | undefined, otp: OtpState | null | undefined): "otpLocked" | "otpInvalid" | "otpGeneric" {
  if (code === "OTP_LOCKED" || otp?.locked) return "otpLocked";
  if (code === "OTP_INVALID") return "otpInvalid";
  return "otpGeneric";
}

/** Statuses where a job is live and should be restored to the foreground after an app restart. */
export const LIVE_JOB_STATUSES = ["pandit_assigned", "pandit_en_route", "pandit_arrived", "in_progress"] as const;

/** The local view of a job after a step was queued offline, so the screen can carry on (and tracking can start) before the server confirms. */
export function applyOptimistic<T extends JobFlags & { status: string }>(job: T, action: Exclude<JobAction, "start">): T {
  switch (action) {
    case "depart":
      return { ...job, status: "pandit_en_route", canDepart: false, canArrive: true };
    case "arrive":
      return { ...job, status: "pandit_arrived", canArrive: false, canStart: true };
    case "complete":
      return { ...job, status: "completed", canComplete: false };
  }
}
