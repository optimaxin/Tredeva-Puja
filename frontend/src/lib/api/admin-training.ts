/**
 * Admin training modules API (Phase 3 addendum, `training.manage`). The admin view includes the
 * quiz WITH correct answers; pandits never get them.
 */
import { createSender, enc, type ApiOptions } from "./send";

export interface LocalizedText {
  en: string;
  hi?: string;
}

export interface QuizQuestion {
  id: string;
  text: LocalizedText;
  options: LocalizedText[];
  correctIndex: number;
}

export interface AdminTrainingModule {
  id: string;
  slug: string;
  titleEn: string;
  titleHi: string | null;
  descriptionEn: string | null;
  descriptionHi: string | null;
  videoUrl: string;
  required: boolean;
  position: number;
  passPercent: number;
  /** false once soft-deleted (progress rows are kept). */
  active?: boolean;
  quiz: QuizQuestion[] | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface TrainingModuleInput {
  slug: string;
  titleEn: string;
  titleHi?: string;
  descriptionEn?: string;
  descriptionHi?: string;
  videoUrl: string;
  required: boolean;
  position: number;
  passPercent: number;
  quiz: QuizQuestion[] | null;
}

export function createAdminTrainingApi(options: ApiOptions = {}) {
  const send = createSender(options);
  return {
    list: async () =>
      (await send<{ items: AdminTrainingModule[] }>("GET", "/admin/training/modules"))
        .items,
    /** 409 SLUG_TAKEN. */
    create: (input: TrainingModuleInput) =>
      send<AdminTrainingModule>("POST", "/admin/training/modules", { json: input }),
    update: (id: string, input: Partial<TrainingModuleInput>) =>
      send<AdminTrainingModule>("PATCH", `/admin/training/modules/${enc(id)}`, {
        json: input,
      }),
    /** Soft delete (active = false). */
    remove: (id: string) => send<void>("DELETE", `/admin/training/modules/${enc(id)}`),
  };
}

export type AdminTrainingApi = ReturnType<typeof createAdminTrainingApi>;

export const adminTrainingApi: AdminTrainingApi = createAdminTrainingApi();
