import { describe, expect, it } from "vitest";
import type { AdminTrainingModule } from "@/lib/api/admin-training";
import {
  addOption,
  emptyModuleForm,
  emptyQuestion,
  formToInput,
  hasModuleErrors,
  MAX_OPTIONS,
  MAX_QUESTIONS,
  moduleToForm,
  removeOption,
  validateModuleForm,
  validateQuestion,
  type ModuleForm,
  type QuestionForm,
} from "./training-form";

const question = (over: Partial<QuestionForm> = {}): QuestionForm => ({
  id: "q1",
  textEn: "Which is right?",
  textHi: "",
  options: [
    { en: "A", hi: "" },
    { en: "B", hi: "" },
  ],
  correctIndex: 0,
  ...over,
});

const valid = (over: Partial<ModuleForm> = {}): ModuleForm => ({
  ...emptyModuleForm(1),
  slug: "code-of-conduct",
  titleEn: "Code of conduct",
  videoUrl: "https://videos.example.com/coc.mp4",
  ...over,
});

describe("validateModuleForm", () => {
  it("accepts a video-only module", () => {
    expect(hasModuleErrors(validateModuleForm(valid()))).toBe(false);
  });

  it("checks the slug pattern", () => {
    expect(validateModuleForm(valid({ slug: "" })).slug).toBe("required");
    for (const bad of ["ab", "Has-Caps", "has space", "a".repeat(61), "under_score"]) {
      expect(validateModuleForm(valid({ slug: bad })).slug, bad).toBe("invalid");
    }
    expect(validateModuleForm(valid({ slug: "abc" })).slug).toBeUndefined();
    expect(validateModuleForm(valid({ slug: "a".repeat(60) })).slug).toBeUndefined();
  });

  it("needs an English title and an https video link", () => {
    const e = validateModuleForm(valid({ titleEn: " ", videoUrl: "http://x.com/v.mp4" }));
    expect(e.titleEn).toBe("required");
    expect(e.videoUrl).toBe("invalid");
    expect(validateModuleForm(valid({ videoUrl: "" })).videoUrl).toBe("required");
    expect(validateModuleForm(valid({ videoUrl: "not a url" })).videoUrl).toBe("invalid");
  });

  it("position is a whole number >= 0; pass mark is 1..100", () => {
    expect(validateModuleForm(valid({ position: "-1" })).position).toBe("invalid");
    expect(validateModuleForm(valid({ position: "1.5" })).position).toBe("invalid");
    expect(validateModuleForm(valid({ position: "0" })).position).toBeUndefined();
    expect(validateModuleForm(valid({ passPercent: "0" })).passPercent).toBe("invalid");
    expect(validateModuleForm(valid({ passPercent: "101" })).passPercent).toBe("invalid");
    expect(validateModuleForm(valid({ passPercent: "100" })).passPercent).toBeUndefined();
    expect(validateModuleForm(valid({ passPercent: "abc" })).passPercent).toBe("invalid");
  });

  it("ignores the questions when the quiz is off", () => {
    const e = validateModuleForm(
      valid({ hasQuiz: false, questions: [question({ textEn: "" })] }),
    );
    expect(hasModuleErrors(e)).toBe(false);
  });

  it("a quiz needs at least one question", () => {
    expect(validateModuleForm(valid({ hasQuiz: true, questions: [] })).quiz).toBe(
      "empty",
    );
  });

  it("a quiz has at most 30 questions", () => {
    const many = Array.from({ length: MAX_QUESTIONS + 1 }, (_, i) =>
      question({ id: `q${i + 1}` }),
    );
    expect(validateModuleForm(valid({ hasQuiz: true, questions: many })).quiz).toBe(
      "tooMany",
    );
    expect(
      validateModuleForm(
        valid({ hasQuiz: true, questions: many.slice(0, MAX_QUESTIONS) }),
      ).quiz,
    ).toBeUndefined();
  });

  it("reports per-question problems at the right index", () => {
    const e = validateModuleForm(
      valid({
        hasQuiz: true,
        questions: [question(), question({ id: "q2", textEn: "" })],
      }),
    );
    expect(e.questions[0]).toBeUndefined();
    expect(e.questions[1]).toEqual({ text: "required" });
    expect(hasModuleErrors(e)).toBe(true);
  });
});

describe("validateQuestion", () => {
  const all = (q: QuestionForm) => [q];

  it("passes a complete question", () => {
    expect(validateQuestion(question(), 0, all(question()))).toBeUndefined();
  });

  it("needs English text", () => {
    expect(validateQuestion(question({ textEn: "  " }), 0, [])).toMatchObject({
      text: "required",
    });
  });

  it("needs a chosen correct answer in range", () => {
    expect(validateQuestion(question({ correctIndex: null }), 0, [])).toMatchObject({
      correct: "required",
    });
    expect(validateQuestion(question({ correctIndex: 2 }), 0, [])).toMatchObject({
      correct: "required",
    });
    expect(validateQuestion(question({ correctIndex: 1 }), 0, [])).toBeUndefined();
  });

  it("every answer needs English text, and 2..6 answers", () => {
    expect(
      validateQuestion(
        question({
          options: [
            { en: "A", hi: "" },
            { en: " ", hi: "" },
          ],
        }),
        0,
        [],
      ),
    ).toMatchObject({ emptyOptions: [1] });
    expect(
      validateQuestion(
        question({ options: [{ en: "A", hi: "" }], correctIndex: 0 }),
        0,
        [],
      ),
    ).toMatchObject({ optionCount: "invalid" });
    const seven = Array.from({ length: MAX_OPTIONS + 1 }, (_, i) => ({
      en: `O${i}`,
      hi: "",
    }));
    expect(validateQuestion(question({ options: seven }), 0, [])).toMatchObject({
      optionCount: "invalid",
    });
  });

  it("question ids must be unique", () => {
    const a = question({ id: "q1" });
    const b = question({ id: "q1" });
    expect(validateQuestion(a, 0, [a, b])).toBeUndefined();
    expect(validateQuestion(b, 1, [a, b])).toMatchObject({ id: "duplicate" });
    expect(validateQuestion(question({ id: " " }), 0, [])).toMatchObject({
      id: "required",
    });
  });
});

describe("quiz editing helpers", () => {
  it("emptyQuestion picks the next free id with two blank answers", () => {
    const first = emptyQuestion([]);
    expect(first.id).toBe("q1");
    expect(first.options).toHaveLength(2);
    expect(first.correctIndex).toBeNull();
    expect(emptyQuestion([question({ id: "q1" }), question({ id: "q2" })]).id).toBe("q3");
    // A gap or an out-of-order id never produces a duplicate.
    expect(emptyQuestion([question({ id: "q2" })]).id).toBe("q3");
  });

  it("removeOption keeps the correct answer on the same option", () => {
    const q = question({
      options: [
        { en: "A", hi: "" },
        { en: "B", hi: "" },
        { en: "C", hi: "" },
      ],
      correctIndex: 2,
    });
    expect(removeOption(q, 0).correctIndex).toBe(1);
    expect(removeOption(q, 2).correctIndex).toBeNull();
    expect(removeOption(q, 1).correctIndex).toBe(1);
  });

  it("never goes below two answers or above six", () => {
    const two = question();
    expect(removeOption(two, 0)).toBe(two);
    let q = two;
    for (let i = 0; i < 10; i += 1) q = addOption(q);
    expect(q.options).toHaveLength(MAX_OPTIONS);
  });
});

describe("formToInput", () => {
  it("trims, parses numbers and leaves out empty Hindi fields", () => {
    const input = formToInput(
      valid({
        slug: " code-of-conduct ",
        position: "3",
        passPercent: "80",
        hasQuiz: true,
        questions: [
          question({
            textHi: "कौन सही है?",
            options: [
              { en: "A", hi: "क" },
              { en: "B", hi: "" },
            ],
          }),
        ],
      }),
    );
    expect(input).toEqual({
      slug: "code-of-conduct",
      titleEn: "Code of conduct",
      videoUrl: "https://videos.example.com/coc.mp4",
      required: true,
      position: 3,
      passPercent: 80,
      quiz: [
        {
          id: "q1",
          text: { en: "Which is right?", hi: "कौन सही है?" },
          options: [{ en: "A", hi: "क" }, { en: "B" }],
          correctIndex: 0,
        },
      ],
    });
  });

  it("sends quiz: null when the quiz is off", () => {
    expect(
      formToInput(valid({ hasQuiz: false, questions: [question()] })).quiz,
    ).toBeNull();
  });
});

describe("moduleToForm", () => {
  it("round-trips through the form", () => {
    const m: AdminTrainingModule = {
      id: "m1",
      slug: "intro",
      titleEn: "Intro",
      titleHi: null,
      descriptionEn: "d",
      descriptionHi: null,
      videoUrl: "https://v.example.com/a.mp4",
      required: false,
      position: 2,
      passPercent: 60,
      quiz: [
        {
          id: "q9",
          text: { en: "Q?" },
          options: [{ en: "Y", hi: "हाँ" }, { en: "N" }],
          correctIndex: 1,
        },
      ],
    };
    const form = moduleToForm(m);
    expect(form.hasQuiz).toBe(true);
    expect(form.questions[0]).toMatchObject({ id: "q9", textHi: "", correctIndex: 1 });
    expect(hasModuleErrors(validateModuleForm(form))).toBe(false);
    expect(formToInput(form)).toMatchObject({
      slug: "intro",
      position: 2,
      passPercent: 60,
      required: false,
      quiz: m.quiz,
    });
  });

  it("a module without questions has the quiz off", () => {
    const f = moduleToForm({
      id: "m",
      slug: "abc",
      titleEn: "T",
      titleHi: null,
      descriptionEn: null,
      descriptionHi: null,
      videoUrl: "https://v.example.com/a.mp4",
      required: true,
      position: 1,
      passPercent: 70,
      quiz: null,
    });
    expect(f.hasQuiz).toBe(false);
    expect(f.questions).toEqual([]);
  });
});
