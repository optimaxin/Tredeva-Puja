/**
 * The onboarding checklist for an account an admin created (docs/PHASE3_CONTRACT.md addendum 2):
 * change the temporary password, add bank details, finish training, acknowledge the policies,
 * confirm the weekly schedule, then wait for the admin to approve. Pure, so it can be tested.
 */
import type { Availability, PanditApplication, TrainingOverview } from "@/lib/api/pandit";

export const ONBOARDING_KEYS = [
  "password",
  "bank",
  "training",
  "policies",
  "schedule",
  "approval",
] as const;
export type OnboardingKey = (typeof ONBOARDING_KEYS)[number];

export interface OnboardingItem {
  key: OnboardingKey;
  done: boolean;
  /** Where to go to do it. */
  href: string | null;
  /** Extra numbers for the sentence ("2 of 3 modules"). */
  detail?: { done: number; total: number };
}

export interface OnboardingInput {
  mustChangePassword: boolean;
  app: Pick<PanditApplication, "status" | "bank">;
  /** null while it could not be loaded: the item is shown as not done. */
  training: TrainingOverview | null;
  availability: Pick<Availability, "weekly"> | null;
}

export function buildOnboardingItems({
  mustChangePassword,
  app,
  training,
  availability,
}: OnboardingInput): OnboardingItem[] {
  const modules = (training?.modules ?? []).filter((m) => m.required);
  const modulesDone = modules.filter(
    (m) => m.videoCompleted && (m.quiz === null || m.quiz.passed),
  ).length;
  const policies = (training?.policies ?? []).filter((p) => p.required);
  const policiesDone = policies.filter((p) => p.acknowledgedAt !== null).length;

  return [
    {
      key: "password",
      done: !mustChangePassword,
      href: mustChangePassword ? "/pandit/change-password" : null,
    },
    { key: "bank", done: app.bank !== null, href: "/pandit/bank" },
    {
      key: "training",
      done: training !== null && modulesDone === modules.length,
      href: "/pandit/training",
      detail: { done: modulesDone, total: modules.length },
    },
    {
      key: "policies",
      done: training !== null && policiesDone === policies.length,
      href: "/pandit/training",
      detail: { done: policiesDone, total: policies.length },
    },
    {
      key: "schedule",
      done: (availability?.weekly.length ?? 0) > 0,
      href: "/pandit/availability",
    },
    { key: "approval", done: app.status === "approved", href: null },
  ];
}

/** Everything the pandit controls is done; only the admin's approval is left. */
export function awaitingApproval(items: readonly OnboardingItem[]): boolean {
  return items.every((i) => i.key === "approval" || i.done) && !items.at(-1)?.done;
}
