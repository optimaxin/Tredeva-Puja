import type {
  PolicyRecord,
  TrainingModuleRecord,
  TrainingProgressRecord,
} from './repositories/records.js';

export interface Prerequisites {
  met: boolean;
  /** `training:<slug>` or `policy:<kind>`. */
  missing: string[];
}

export const hasQuiz = (m: TrainingModuleRecord): boolean => (m.quiz?.length ?? 0) > 0;

export function moduleSatisfied(
  m: TrainingModuleRecord,
  p: TrainingProgressRecord | undefined,
): boolean {
  if (!p?.videoCompletedAt) return false;
  return !hasQuiz(m) || p.passedAt !== null;
}

/**
 * What must be done before `approve`: every required module watched (and its quiz passed) and the
 * newest version of every required policy acknowledged.
 */
export function computePrerequisites(input: {
  modules: TrainingModuleRecord[];
  progress: TrainingProgressRecord[];
  policies: PolicyRecord[];
  acks: Map<string, Date>;
}): Prerequisites {
  const byModule = new Map(input.progress.map((p) => [p.moduleId, p]));
  const missing: string[] = [];
  for (const m of input.modules) {
    if (m.required && !moduleSatisfied(m, byModule.get(m.id))) missing.push(`training:${m.slug}`);
  }
  for (const p of input.policies) {
    if (p.required && !input.acks.has(p.id)) missing.push(`policy:${p.kind}`);
  }
  return { met: missing.length === 0, missing };
}
