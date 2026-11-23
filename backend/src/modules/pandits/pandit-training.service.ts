import { Inject, Injectable } from '@nestjs/common';
import type { Locale } from '../../db/schema/enums.js';
import { MAX_QUIZ_ATTEMPTS } from './constants.js';
import type { PolicyView, QuizSubmissionInput, TrainingModuleView } from './dto/schemas.js';
import {
  alreadyClosed,
  moduleNotFound,
  policyNotFound,
  quizAttemptsExhausted,
  validationError,
} from './errors.js';
import { pick } from './locale.js';
import { PanditApplicationService } from './pandit-application.service.js';
import { computePrerequisites, hasQuiz } from './prerequisites.js';
import type {
  PolicyRecord,
  TrainingModuleRecord,
  TrainingProgressRecord,
} from './repositories/records.js';
import {
  TRAINING_REPOSITORY,
  type TrainingRepository,
} from './repositories/training.repository.js';

@Injectable()
export class PanditTrainingService {
  constructor(
    @Inject(TRAINING_REPOSITORY) private readonly training: TrainingRepository,
    private readonly application: PanditApplicationService,
  ) {}

  async overview(userId: string, locale: Locale) {
    const p = await this.application.requireOwn(userId);
    const [modules, progress, policies, acks] = await Promise.all([
      this.training.listModules(),
      this.training.progressFor(p.id),
      this.training.listLatestPolicies(),
      this.training.acks(p.id),
    ]);
    const byModule = new Map(progress.map((x) => [x.moduleId, x]));
    return {
      modules: modules.map((m) => this.moduleView(m, byModule.get(m.id), locale)),
      policies: policies.map((x) => this.policyView(x, acks.get(x.id), locale)),
      prerequisitesMet: computePrerequisites({ modules, progress, policies, acks }).met,
    };
  }

  /** The questions without their answers: `correctIndex` never leaves the server. */
  async quiz(userId: string, moduleId: string, locale: Locale) {
    await this.application.requireOwn(userId);
    const m = await this.training.findModule(moduleId);
    if (!m || !hasQuiz(m)) throw moduleNotFound();
    return {
      questions: (m.quiz ?? []).map((q) => ({
        id: q.id,
        text: pick(locale, q.text.en, q.text.hi),
        options: q.options.map((o) => pick(locale, o.en, o.hi)),
      })),
    };
  }

  async completeVideo(
    userId: string,
    moduleId: string,
    locale: Locale,
  ): Promise<TrainingModuleView> {
    const p = await this.writable(userId);
    const m = await this.training.findModule(moduleId);
    if (!m) throw moduleNotFound();
    const progress = await this.training.markVideoComplete(p.id, m.id);
    return this.moduleView(m, progress, locale);
  }

  async submitQuiz(userId: string, moduleId: string, input: QuizSubmissionInput) {
    const p = await this.writable(userId);
    const m = await this.training.findModule(moduleId);
    if (!m || !hasQuiz(m)) throw moduleNotFound();
    const questions = m.quiz ?? [];
    const known = new Set(questions.map((q) => q.id));
    const answers = new Map<string, number>();
    for (const [i, a] of input.answers.entries()) {
      if (!known.has(a.questionId)) {
        throw validationError(`answers.${i}.questionId`, 'unknown question');
      }
      if (answers.has(a.questionId)) {
        throw validationError(`answers.${i}.questionId`, 'answered twice');
      }
      answers.set(a.questionId, a.optionIndex);
    }
    // Unanswered questions count as wrong.
    const correct = questions.filter((q) => answers.get(q.id) === q.correctIndex).length;
    const scorePercent = Math.round((correct / questions.length) * 100);
    const result = await this.training.recordQuizAttempt(
      p.id,
      m.id,
      scorePercent,
      m.passPercent,
      MAX_QUIZ_ATTEMPTS,
    );
    if (!result.ok) throw quizAttemptsExhausted();
    // `passed` is this attempt's outcome; the module's overall state is in GET /pandit/training.
    return {
      scorePercent,
      passed: scorePercent >= m.passPercent,
      attempts: result.progress.attempts,
    };
  }

  async acknowledgePolicy(
    userId: string,
    policyId: string,
    ip: string | null,
    userAgent: string | null,
    locale: Locale,
  ): Promise<PolicyView> {
    const p = await this.writable(userId);
    const policy = await this.training.findPolicy(policyId);
    const latest = await this.training.listLatestPolicies();
    // Only the newest version of a policy can be acknowledged.
    if (!policy || !latest.some((l) => l.id === policy.id)) throw policyNotFound();
    const ackedAt = await this.training.acknowledge(p.id, policy.id, ip, userAgent);
    return this.policyView(policy, ackedAt, locale);
  }

  private async writable(userId: string) {
    const p = await this.application.requireOwn(userId);
    if (p.status === 'deactivated') throw alreadyClosed();
    return p;
  }

  private moduleView(
    m: TrainingModuleRecord,
    p: TrainingProgressRecord | undefined,
    locale: Locale,
  ): TrainingModuleView {
    return {
      id: m.id,
      slug: m.slug,
      title: pick(locale, m.titleEn, m.titleHi),
      description: m.descriptionEn ? pick(locale, m.descriptionEn, m.descriptionHi) : null,
      videoUrl: m.videoUrl,
      required: m.required,
      position: m.position,
      videoCompleted: Boolean(p?.videoCompletedAt),
      quiz: hasQuiz(m)
        ? {
            questionCount: m.quiz?.length ?? 0,
            passPercent: m.passPercent,
            attempts: p?.attempts ?? 0,
            passed: Boolean(p?.passedAt),
            bestScorePercent: p?.bestScorePercent ?? null,
          }
        : null,
    };
  }

  private policyView(p: PolicyRecord, ackedAt: Date | undefined, locale: Locale): PolicyView {
    return {
      id: p.id,
      kind: p.kind,
      version: p.version,
      title: pick(locale, p.titleEn, p.titleHi),
      bodyMarkdown: pick(locale, p.bodyEn, p.bodyHi),
      required: p.required,
      acknowledgedAt: ackedAt?.toISOString() ?? null,
    };
  }
}
