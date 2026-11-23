import type { QuizAnswer, QuizQuestion } from "@/lib/api/pandit";

/** True when the URL is a direct video file the browser can play in a <video> element. */
export function isDirectVideo(url: string): boolean {
  try {
    return /\.(mp4|webm|ogg|m4v)$/i.test(new URL(url).pathname);
  } catch {
    return false;
  }
}

/** Every question needs an answer before the quiz can be submitted. */
export function unansweredCount(
  questions: readonly QuizQuestion[],
  answers: Readonly<Record<string, number>>,
): number {
  return questions.filter((q) => answers[q.id] === undefined).length;
}

export function toAnswers(answers: Readonly<Record<string, number>>): QuizAnswer[] {
  return Object.entries(answers).map(([questionId, optionIndex]) => ({
    questionId,
    optionIndex,
  }));
}
