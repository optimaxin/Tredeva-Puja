import type {
  AdminTrainingModule,
  QuizQuestion,
  TrainingModuleInput,
} from "@/lib/api/admin-training";

export const SLUG_PATTERN = /^[a-z0-9-]{3,60}$/;
export const MAX_QUESTIONS = 30;
export const MIN_OPTIONS = 2;
export const MAX_OPTIONS = 6;

export interface OptionForm {
  en: string;
  hi: string;
}

export interface QuestionForm {
  id: string;
  textEn: string;
  textHi: string;
  options: OptionForm[];
  /** null until the admin picks the correct answer. */
  correctIndex: number | null;
}

export interface ModuleForm {
  slug: string;
  titleEn: string;
  titleHi: string;
  descriptionEn: string;
  descriptionHi: string;
  videoUrl: string;
  required: boolean;
  /** Text inputs, parsed on submit. */
  position: string;
  passPercent: string;
  hasQuiz: boolean;
  questions: QuestionForm[];
}

export function emptyQuestion(existing: readonly QuestionForm[] = []): QuestionForm {
  const taken = new Set(existing.map((q) => q.id));
  let n = existing.length + 1;
  while (taken.has(`q${n}`)) n += 1;
  return {
    id: `q${n}`,
    textEn: "",
    textHi: "",
    options: [
      { en: "", hi: "" },
      { en: "", hi: "" },
    ],
    correctIndex: null,
  };
}

export function emptyModuleForm(position = 1): ModuleForm {
  return {
    slug: "",
    titleEn: "",
    titleHi: "",
    descriptionEn: "",
    descriptionHi: "",
    videoUrl: "",
    required: true,
    position: String(position),
    passPercent: "70",
    hasQuiz: false,
    questions: [],
  };
}

export function moduleToForm(m: AdminTrainingModule): ModuleForm {
  return {
    slug: m.slug,
    titleEn: m.titleEn,
    titleHi: m.titleHi ?? "",
    descriptionEn: m.descriptionEn ?? "",
    descriptionHi: m.descriptionHi ?? "",
    videoUrl: m.videoUrl,
    required: m.required,
    position: String(m.position),
    passPercent: String(m.passPercent),
    hasQuiz: m.quiz !== null && m.quiz.length > 0,
    questions: (m.quiz ?? []).map((q) => ({
      id: q.id,
      textEn: q.text.en,
      textHi: q.text.hi ?? "",
      options: q.options.map((o) => ({ en: o.en, hi: o.hi ?? "" })),
      correctIndex: q.correctIndex,
    })),
  };
}

export type FieldCode = "required" | "invalid";

export interface QuestionErrors {
  text?: "required";
  /** Fewer than 2 or more than 6 options. */
  optionCount?: "invalid";
  /** Indexes of options whose English text is empty. */
  emptyOptions?: number[];
  correct?: "required";
  id?: "duplicate" | "required";
}

export interface ModuleFormErrors {
  slug?: FieldCode;
  titleEn?: "required";
  videoUrl?: FieldCode;
  position?: "invalid";
  passPercent?: "invalid";
  quiz?: "empty" | "tooMany";
  /** Same length as `questions`; undefined entries have no problem. */
  questions: (QuestionErrors | undefined)[];
}

export const hasModuleErrors = (e: ModuleFormErrors): boolean =>
  Object.entries(e).some(([key, value]) =>
    key === "questions" ? (value as unknown[]).some(Boolean) : Boolean(value),
  );

const isHttps = (value: string) => {
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
};

const isWholeNumber = (value: string, min: number, max: number) => {
  if (!/^\d+$/.test(value.trim())) return false;
  const n = Number(value);
  return n >= min && n <= max;
};

export function validateQuestion(
  q: QuestionForm,
  index: number,
  all: readonly QuestionForm[],
): QuestionErrors | undefined {
  const e: QuestionErrors = {};
  if (q.id.trim() === "") e.id = "required";
  else if (all.some((other, i) => i < index && other.id === q.id)) e.id = "duplicate";
  if (q.textEn.trim() === "") e.text = "required";
  if (q.options.length < MIN_OPTIONS || q.options.length > MAX_OPTIONS) {
    e.optionCount = "invalid";
  }
  const empty = q.options.flatMap((o, i) => (o.en.trim() === "" ? [i] : []));
  if (empty.length > 0) e.emptyOptions = empty;
  if (
    q.correctIndex === null ||
    q.correctIndex < 0 ||
    q.correctIndex >= q.options.length
  ) {
    e.correct = "required";
  }
  return Object.keys(e).length > 0 ? e : undefined;
}

export function validateModuleForm(form: ModuleForm): ModuleFormErrors {
  const errors: ModuleFormErrors = { questions: [] };
  if (form.slug.trim() === "") errors.slug = "required";
  else if (!SLUG_PATTERN.test(form.slug.trim())) errors.slug = "invalid";
  if (form.titleEn.trim() === "") errors.titleEn = "required";
  if (form.videoUrl.trim() === "") errors.videoUrl = "required";
  else if (!isHttps(form.videoUrl.trim())) errors.videoUrl = "invalid";
  if (!isWholeNumber(form.position, 0, 9999)) errors.position = "invalid";
  if (!isWholeNumber(form.passPercent, 1, 100)) errors.passPercent = "invalid";

  if (form.hasQuiz) {
    if (form.questions.length === 0) errors.quiz = "empty";
    else if (form.questions.length > MAX_QUESTIONS) errors.quiz = "tooMany";
    errors.questions = form.questions.map((q, i) =>
      validateQuestion(q, i, form.questions),
    );
  }
  return errors;
}

const optional = (value: string) => {
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
};

/** Request body. Assumes validateModuleForm found nothing. Empty Hindi fields are left out. */
export function formToInput(form: ModuleForm): TrainingModuleInput {
  const quiz: QuizQuestion[] | null =
    form.hasQuiz && form.questions.length > 0
      ? form.questions.map((q) => ({
          id: q.id.trim(),
          text: {
            en: q.textEn.trim(),
            ...(optional(q.textHi) ? { hi: q.textHi.trim() } : {}),
          },
          options: q.options.map((o) => ({
            en: o.en.trim(),
            ...(optional(o.hi) ? { hi: o.hi.trim() } : {}),
          })),
          correctIndex: q.correctIndex as number,
        }))
      : null;
  return {
    slug: form.slug.trim(),
    titleEn: form.titleEn.trim(),
    ...(optional(form.titleHi) ? { titleHi: form.titleHi.trim() } : {}),
    ...(optional(form.descriptionEn) ? { descriptionEn: form.descriptionEn.trim() } : {}),
    ...(optional(form.descriptionHi) ? { descriptionHi: form.descriptionHi.trim() } : {}),
    videoUrl: form.videoUrl.trim(),
    required: form.required,
    position: Number(form.position),
    passPercent: Number(form.passPercent),
    quiz,
  };
}

/** Removing an option keeps the correct answer pointing at the same option (or clears it). */
export function removeOption(q: QuestionForm, index: number): QuestionForm {
  if (q.options.length <= MIN_OPTIONS) return q;
  const options = q.options.filter((_, i) => i !== index);
  let correct = q.correctIndex;
  if (correct !== null) {
    if (correct === index) correct = null;
    else if (correct > index) correct -= 1;
  }
  return { ...q, options, correctIndex: correct };
}

export function addOption(q: QuestionForm): QuestionForm {
  if (q.options.length >= MAX_OPTIONS) return q;
  return { ...q, options: [...q.options, { en: "", hi: "" }] };
}
