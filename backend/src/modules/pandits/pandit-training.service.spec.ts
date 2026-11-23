import { codeOf } from './testing/helpers.js';
import { createPanditsKit, type PanditsKit } from './testing/kit.js';

const QUIZ = [
  {
    id: 'q1',
    text: { en: 'Which is right?', hi: 'सही क्या है?' },
    options: [
      { en: 'A', hi: 'अ' },
      { en: 'B', hi: 'ब' },
    ],
    correctIndex: 1,
  },
  {
    id: 'q2',
    text: { en: 'Second?' },
    options: [{ en: 'X' }, { en: 'Y' }, { en: 'Z' }],
    correctIndex: 2,
  },
];

async function setup() {
  const kit = createPanditsKit();
  const u = kit.applicant();
  await kit.application.start(u.id);
  const quizModule = kit.mem.training.seedModule({
    slug: 'ethics',
    titleEn: 'Ethics',
    titleHi: 'आचरण',
    quiz: QUIZ,
    passPercent: 60,
  });
  return { kit, u, quizModule };
}

const answers = (...idx: number[]) => ({
  answers: idx.map((optionIndex, i) => ({ questionId: `q${i + 1}`, optionIndex })),
});

describe('PanditTrainingService', () => {
  it('needs an application', async () => {
    const kit = createPanditsKit();
    expect(await codeOf(kit.training.overview(kit.applicant().id, 'en'))).toBe(
      'APPLICATION_NOT_FOUND',
    );
  });

  it('never sends correct answers to the client', async () => {
    const { kit, u, quizModule } = await setup();
    const quiz = await kit.training.quiz(u.id, quizModule.id, 'en');
    expect(quiz.questions).toEqual([
      { id: 'q1', text: 'Which is right?', options: ['A', 'B'] },
      { id: 'q2', text: 'Second?', options: ['X', 'Y', 'Z'] },
    ]);
    expect(JSON.stringify(quiz)).not.toMatch(/correct/i);
    const overview = await kit.training.overview(u.id, 'en');
    expect(JSON.stringify(overview)).not.toMatch(/correct/i);
  });

  it('serves Hindi where it exists and falls back to English where it does not', async () => {
    const { kit, u, quizModule } = await setup();
    const quiz = await kit.training.quiz(u.id, quizModule.id, 'hi');
    expect(quiz.questions[0]).toEqual({ id: 'q1', text: 'सही क्या है?', options: ['अ', 'ब'] });
    expect(quiz.questions[1]!.text).toBe('Second?');
    expect((await kit.training.overview(u.id, 'hi')).modules[0]!.title).toBe('आचरण');
  });

  it('404 MODULE_NOT_FOUND for a module with no quiz or an unknown id', async () => {
    const { kit, u } = await setup();
    const plain = kit.mem.training.seedModule({ slug: 'plain', quiz: null });
    expect(await codeOf(kit.training.quiz(u.id, plain.id, 'en'))).toBe('MODULE_NOT_FOUND');
    expect(await codeOf(kit.training.submitQuiz(u.id, plain.id, answers(0)))).toBe(
      'MODULE_NOT_FOUND',
    );
    expect(
      await codeOf(kit.training.completeVideo(u.id, '00000000-0000-4000-8000-000000000000', 'en')),
    ).toBe('MODULE_NOT_FOUND');
  });

  describe('quiz scoring', () => {
    it('scores, tracks attempts and keeps the best score; passing needs passPercent', async () => {
      const { kit, u, quizModule } = await setup();
      const first = await kit.training.submitQuiz(u.id, quizModule.id, answers(0, 0));
      expect(first).toEqual({ scorePercent: 0, passed: false, attempts: 1 });
      const second = await kit.training.submitQuiz(u.id, quizModule.id, answers(1, 0));
      expect(second).toEqual({ scorePercent: 50, passed: false, attempts: 2 });
      const third = await kit.training.submitQuiz(u.id, quizModule.id, answers(1, 2));
      expect(third).toEqual({ scorePercent: 100, passed: true, attempts: 3 });
      // a later bad attempt does not lose the pass
      await kit.training.submitQuiz(u.id, quizModule.id, answers(0, 0));
      const view = (await kit.training.overview(u.id, 'en')).modules[0]!;
      expect(view.quiz).toMatchObject({
        attempts: 4,
        passed: true,
        bestScorePercent: 100,
        passPercent: 60,
      });
    });

    it('counts unanswered questions as wrong and rejects unknown or repeated questions', async () => {
      const { kit, u, quizModule } = await setup();
      const partial = await kit.training.submitQuiz(u.id, quizModule.id, {
        answers: [{ questionId: 'q2', optionIndex: 2 }],
      });
      expect(partial.scorePercent).toBe(50);
      expect(
        await codeOf(
          kit.training.submitQuiz(u.id, quizModule.id, {
            answers: [{ questionId: 'nope', optionIndex: 0 }],
          }),
        ),
      ).toBe('VALIDATION_ERROR');
      expect(
        await codeOf(
          kit.training.submitQuiz(u.id, quizModule.id, {
            answers: [
              { questionId: 'q1', optionIndex: 1 },
              { questionId: 'q1', optionIndex: 0 },
            ],
          }),
        ),
      ).toBe('VALIDATION_ERROR');
    });

    it('stops after 10 attempts with 429 QUIZ_ATTEMPTS_EXHAUSTED and records nothing more', async () => {
      const { kit, u, quizModule } = await setup();
      for (let i = 0; i < 10; i++)
        await kit.training.submitQuiz(u.id, quizModule.id, answers(0, 0));
      expect(await codeOf(kit.training.submitQuiz(u.id, quizModule.id, answers(1, 2)))).toBe(
        'QUIZ_ATTEMPTS_EXHAUSTED',
      );
      const view = (await kit.training.overview(u.id, 'en')).modules[0]!;
      expect(view.quiz).toMatchObject({ attempts: 10, passed: false });
    });
  });

  it('marks videos complete idempotently', async () => {
    const { kit, u } = await setup();
    const m = kit.mem.training.seedModule({ slug: 'intro', quiz: null });
    const a = await kit.training.completeVideo(u.id, m.id, 'en');
    const stamp = kit.mem.store.progress.find((p) => p.moduleId === m.id)!.videoCompletedAt;
    const b = await kit.training.completeVideo(u.id, m.id, 'en');
    expect(a.videoCompleted).toBe(true);
    expect(b.videoCompleted).toBe(true);
    expect(kit.mem.store.progress.find((p) => p.moduleId === m.id)!.videoCompletedAt).toBe(stamp);
  });

  describe('policies', () => {
    function withPolicy(kit: PanditsKit) {
      return kit.mem.training.seedPolicy({
        kind: 'pandit_agreement',
        titleEn: 'Agreement',
        titleHi: 'अनुबंध',
        bodyEn: '# Terms',
      });
    }

    it('records the acknowledgment with time, ip and user agent, once', async () => {
      const { kit, u } = await setup();
      const policy = withPolicy(kit);
      const first = await kit.training.acknowledgePolicy(
        u.id,
        policy.id,
        '203.0.113.5',
        'Mozilla/5.0',
        'en',
      );
      expect(first).toMatchObject({ id: policy.id, title: 'Agreement', bodyMarkdown: '# Terms' });
      expect(first.acknowledgedAt).toEqual(expect.any(String));
      const again = await kit.training.acknowledgePolicy(
        u.id,
        policy.id,
        '198.51.100.7',
        'Other',
        'hi',
      );
      expect(again.acknowledgedAt).toBe(first.acknowledgedAt);
      expect(again.title).toBe('अनुबंध');
      expect(kit.mem.store.acks).toHaveLength(1);
      expect(kit.mem.store.acks[0]).toMatchObject({ ip: '203.0.113.5', ua: 'Mozilla/5.0' });
    });

    it('only the newest version can be acknowledged; a new version needs a fresh acknowledgment', async () => {
      const { kit, u } = await setup();
      const v1 = withPolicy(kit);
      await kit.training.acknowledgePolicy(u.id, v1.id, null, null, 'en');
      expect((await kit.training.overview(u.id, 'en')).prerequisitesMet).toBe(false); // the module is open
      const v2 = kit.mem.training.seedPolicy({ kind: 'pandit_agreement', version: 2 });
      expect(await codeOf(kit.training.acknowledgePolicy(u.id, v1.id, null, null, 'en'))).toBe(
        'POLICY_NOT_FOUND',
      );
      const policies = (await kit.training.overview(u.id, 'en')).policies;
      expect(policies).toHaveLength(1);
      expect(policies[0]).toMatchObject({ id: v2.id, version: 2, acknowledgedAt: null });
      expect(
        await codeOf(
          kit.training.acknowledgePolicy(
            u.id,
            '00000000-0000-4000-8000-000000000000',
            null,
            null,
            'en',
          ),
        ),
      ).toBe('POLICY_NOT_FOUND');
    });

    it('prerequisitesMet turns true when every required module and policy is done', async () => {
      const kit = createPanditsKit();
      const u = kit.applicant();
      await kit.application.start(u.id);
      const m = kit.mem.training.seedModule({ slug: 'a', quiz: null });
      const p = kit.mem.training.seedPolicy({ kind: 'code_of_conduct' });
      expect((await kit.training.overview(u.id, 'en')).prerequisitesMet).toBe(false);
      await kit.training.completeVideo(u.id, m.id, 'en');
      expect((await kit.training.overview(u.id, 'en')).prerequisitesMet).toBe(false);
      await kit.training.acknowledgePolicy(u.id, p.id, null, null, 'en');
      expect((await kit.training.overview(u.id, 'en')).prerequisitesMet).toBe(true);
    });

    it('a deactivated pandit cannot make progress', async () => {
      const kit = createPanditsKit();
      const u = kit.applicant();
      kit.mem.pandits.seed(u.id, { status: 'deactivated' });
      const m = kit.mem.training.seedModule({ slug: 'a', quiz: null });
      expect(await codeOf(kit.training.completeVideo(u.id, m.id, 'en'))).toBe(
        'ALREADY_PANDIT_OR_CLOSED',
      );
    });
  });
});
