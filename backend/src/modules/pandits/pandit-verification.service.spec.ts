import { PANDIT_STATUSES } from '../../db/schema/pandit-enums.js';
import { codeOf, errorOf } from './testing/helpers.js';
import { createPanditsKit, type PanditsKit } from './testing/kit.js';
import { PANDIT_ACTIONS, planTransition, type PanditAction } from './verification-state-machine.js';

const when = () => new Date(Date.now() + 86_400_000).toISOString();
const MEET = 'https://meet.google.com/abc-defg-hij';

/** Seeds the policy + module an approval needs and completes them for this pandit. */
async function completeTraining(kit: PanditsKit, userId: string) {
  const mod = kit.mem.training.seedModule({ slug: 'basics', quiz: null });
  const policy = kit.mem.training.seedPolicy({ kind: 'pandit_agreement' });
  await kit.training.completeVideo(userId, mod.id, 'en');
  await kit.training.acknowledgePolicy(userId, policy.id, '1.2.3.4', 'jest', 'en');
}

describe('PanditVerificationService', () => {
  it('walks pending -> approved, granting the pandit role and mirroring claims', async () => {
    const kit = createPanditsKit();
    const admin = kit.adminUser();
    const u = kit.applicant('fb-pandit');
    const p = await kit.trial(u.id, admin);
    expect(p.status).toBe('trial_puja');
    expect(await kit.identity.users.getRoles(u.id)).not.toContain('pandit');

    await completeTraining(kit, u.id);
    const approved = await kit.verification.adminTransition(
      admin,
      p.id,
      { action: 'approve' },
      kit.meta,
    );

    expect(approved.status).toBe('approved');
    expect(approved.approvedAt).toBeInstanceOf(Date);
    expect(approved.isOnline).toBe(false);
    expect(await kit.identity.users.getRoles(u.id)).toContain('pandit');
    expect(kit.verifier.claimWrites.at(-1)).toMatchObject({ firebaseUid: 'fb-pandit' });
    expect(kit.verifier.claimWrites.at(-1)!.roles).toContain('pandit');
  });

  it('records a status event per transition, attributing the actor (null = the pandit)', async () => {
    const kit = createPanditsKit();
    const admin = kit.adminUser();
    const u = kit.applicant();
    const p = await kit.trial(u.id, admin);
    const events = (await kit.mem.pandits.listEvents(p.id)).reverse();
    expect(events.map((e) => [e.action, e.fromStatus, e.toStatus])).toEqual([
      ['submit', 'pending', 'documents_submitted'],
      ['schedule_interview', 'documents_submitted', 'interview_scheduled'],
      ['pass_interview', 'interview_scheduled', 'trial_puja'],
    ]);
    expect(events[0]!.actorUserId).toBeNull();
    expect(events[1]!.actorUserId).toBe(admin.id);
  });

  describe('submit', () => {
    it('409 APPLICATION_INCOMPLETE lists what is missing', async () => {
      const kit = createPanditsKit();
      const u = kit.applicant();
      await kit.application.start(u.id);
      await kit.application.patch(u.id, { fullName: 'Pt. A' });
      const err = await errorOf(kit.verification.submit(u.id));
      expect(err.code).toBe('APPLICATION_INCOMPLETE');
      expect((err.details as { missing: string[] }).missing).toEqual(
        expect.arrayContaining(['dateOfBirth', 'photo', 'aadhaar', 'pan', 'bank']),
      );
      expect((err.details as { missing: string[] }).missing).not.toContain('fullName');
    });

    it('submits a complete application, stamping submittedAt and clearing the review note', async () => {
      const kit = createPanditsKit();
      const u = kit.applicant();
      const p = await kit.submitted(u.id);
      expect(p.status).toBe('documents_submitted');
      expect(p.submittedAt).toBeInstanceOf(Date);
    });

    it('cannot be submitted twice', async () => {
      const kit = createPanditsKit();
      const u = kit.applicant();
      await kit.submitted(u.id);
      expect(await codeOf(kit.verification.submit(u.id))).toBe('INVALID_TRANSITION');
    });

    it('an admin cannot submit on the pandit’s behalf', async () => {
      const kit = createPanditsKit();
      const admin = kit.adminUser();
      const p = kit.mem.pandits.seed(kit.applicant().id);
      expect(
        await codeOf(kit.verification.adminTransition(admin, p.id, { action: 'submit' }, kit.meta)),
      ).toBe('INVALID_TRANSITION');
    });
  });

  describe('admin actions', () => {
    it('request_changes needs a note, returns to pending and shows the note to the pandit', async () => {
      const kit = createPanditsKit();
      const admin = kit.adminUser();
      const u = kit.applicant();
      const p = await kit.submitted(u.id);
      expect(
        await codeOf(
          kit.verification.adminTransition(admin, p.id, { action: 'request_changes' }, kit.meta),
        ),
      ).toBe('VALIDATION_ERROR');
      const back = await kit.verification.adminTransition(
        admin,
        p.id,
        { action: 'request_changes', note: 'PAN photo is blurry' },
        kit.meta,
      );
      expect(back.status).toBe('pending');
      expect(back.reviewNote).toBe('PAN photo is blurry');
      // editable again, and re-submitting clears the note
      await kit.application.patch(u.id, { bio: 'Updated' });
      const again = await kit.verification.submit(u.id);
      expect(again.status).toBe('documents_submitted');
      expect(again.reviewNote).toBeNull();
    });

    it('schedule_interview validates the time and link, creates one open interview and re-schedules in place', async () => {
      const kit = createPanditsKit();
      const admin = kit.adminUser();
      const p = await kit.submitted(kit.applicant().id);
      const run = (body: Record<string, unknown>) =>
        kit.verification.adminTransition(
          admin,
          p.id,
          { action: 'schedule_interview', ...body },
          kit.meta,
        );

      expect(await codeOf(run({ meetUrl: MEET }))).toBe('VALIDATION_ERROR');
      expect(await codeOf(run({ scheduledAt: when() }))).toBe('VALIDATION_ERROR');
      expect(
        await codeOf(
          run({ scheduledAt: new Date(Date.now() - 60_000).toISOString(), meetUrl: MEET }),
        ),
      ).toBe('VALIDATION_ERROR');
      expect(
        await codeOf(run({ scheduledAt: when(), meetUrl: 'http://insecure.example.com' })),
      ).toBe('VALIDATION_ERROR');

      await run({ scheduledAt: when(), meetUrl: MEET });
      const later = new Date(Date.now() + 3 * 86_400_000).toISOString();
      const second = await run({
        scheduledAt: later,
        meetUrl: 'https://meet.google.com/zzz-yyyy-xxx',
      });
      expect(second.status).toBe('interview_scheduled');
      const interviews = await kit.mem.pandits.listInterviews(p.id);
      expect(interviews).toHaveLength(1);
      expect(interviews[0]!.scheduledAt.toISOString()).toBe(later);
      expect(interviews[0]!.meetUrl).toBe('https://meet.google.com/zzz-yyyy-xxx');
    });

    it('pass_interview closes the interview as passed; reject closes it as failed', async () => {
      const kit = createPanditsKit();
      const admin = kit.adminUser();
      const passed = await kit.trial(kit.applicant().id, admin);
      expect((await kit.mem.pandits.listInterviews(passed.id))[0]!.outcome).toBe('passed');

      const p2 = await kit.submitted(kit.applicant().id);
      await kit.verification.adminTransition(
        admin,
        p2.id,
        { action: 'schedule_interview', scheduledAt: when(), meetUrl: MEET },
        kit.meta,
      );
      const rejected = await kit.verification.adminTransition(
        admin,
        p2.id,
        { action: 'reject', note: 'Failed the interview' },
        kit.meta,
      );
      expect(rejected.status).toBe('rejected');
      expect(rejected.reviewNote).toBe('Failed the interview');
      expect((await kit.mem.pandits.listInterviews(p2.id))[0]!.outcome).toBe('failed');
    });

    it('reject needs a note; reopen returns a rejected application to pending', async () => {
      const kit = createPanditsKit();
      const admin = kit.adminUser();
      const p = await kit.submitted(kit.applicant().id);
      expect(
        await codeOf(kit.verification.adminTransition(admin, p.id, { action: 'reject' }, kit.meta)),
      ).toBe('VALIDATION_ERROR');
      await kit.verification.adminTransition(
        admin,
        p.id,
        { action: 'reject', note: 'Documents do not match' },
        kit.meta,
      );
      const reopened = await kit.verification.adminTransition(
        admin,
        p.id,
        { action: 'reopen', note: 'Will re-check' },
        kit.meta,
      );
      expect(reopened.status).toBe('pending');
    });

    it('approve is blocked until training and policies are done, listing what is missing', async () => {
      const kit = createPanditsKit();
      const admin = kit.adminUser();
      const u = kit.applicant();
      const p = await kit.trial(u.id, admin);
      kit.mem.training.seedModule({ slug: 'basics', quiz: null });
      kit.mem.training.seedModule({ slug: 'optional', quiz: null, required: false });
      kit.mem.training.seedPolicy({ kind: 'pandit_agreement' });
      kit.mem.training.seedPolicy({ kind: 'privacy', required: false });
      const err = await errorOf(
        kit.verification.adminTransition(admin, p.id, { action: 'approve' }, kit.meta),
      );
      expect(err.code).toBe('APPROVAL_PREREQUISITES_UNMET');
      expect((err.details as { missing: string[] }).missing.sort()).toEqual([
        'policy:pandit_agreement',
        'training:basics',
      ]);
      // nothing changed
      expect((await kit.mem.pandits.findById(p.id))!.status).toBe('trial_puja');
      expect(await kit.identity.users.getRoles(u.id)).not.toContain('pandit');
    });

    it('approve is blocked when the bank account failed verification', async () => {
      const kit = createPanditsKit();
      const admin = kit.adminUser();
      const u = kit.applicant();
      const p = await kit.trial(u.id, admin);
      await kit.admin.setBankStatus(
        admin,
        p.id,
        { status: 'failed', note: 'Name mismatch' },
        kit.meta,
      );
      const err = await errorOf(
        kit.verification.adminTransition(admin, p.id, { action: 'approve' }, kit.meta),
      );
      expect(err.code).toBe('APPROVAL_PREREQUISITES_UNMET');
      expect((err.details as { missing: string[] }).missing).toContain('bank_failed');
    });

    it('a quiz-bearing required module needs a passed quiz, not just the video', async () => {
      const kit = createPanditsKit();
      const admin = kit.adminUser();
      const u = kit.applicant();
      const p = await kit.trial(u.id, admin);
      const mod = kit.mem.training.seedModule({
        slug: 'ethics',
        quiz: [
          { id: 'q1', text: { en: 'Q' }, options: [{ en: 'a' }, { en: 'b' }], correctIndex: 1 },
        ],
      });
      await kit.training.completeVideo(u.id, mod.id, 'en');
      expect(
        await codeOf(
          kit.verification.adminTransition(admin, p.id, { action: 'approve' }, kit.meta),
        ),
      ).toBe('APPROVAL_PREREQUISITES_UNMET');
      await kit.training.submitQuiz(u.id, mod.id, {
        answers: [{ questionId: 'q1', optionIndex: 1 }],
      });
      expect(
        (await kit.verification.adminTransition(admin, p.id, { action: 'approve' }, kit.meta))
          .status,
      ).toBe('approved');
    });

    it('suspend revokes the role and forces offline; reinstate restores the role; deactivate is final', async () => {
      const kit = createPanditsKit();
      const admin = kit.adminUser();
      const u = kit.applicant('fb-susp');
      const p = await kit.trial(u.id, admin);
      await kit.verification.adminTransition(admin, p.id, { action: 'approve' }, kit.meta);
      await kit.availability.putWeekly(u.id, {
        windows: [{ weekday: 1, start: '08:00', end: '12:00' }],
      });
      await kit.availability.setOnline(u.id, true);
      expect((await kit.mem.pandits.findById(p.id))!.isOnline).toBe(true);

      const suspended = await kit.verification.adminTransition(
        admin,
        p.id,
        { action: 'suspend', note: 'Complaint under review' },
        kit.meta,
      );
      expect(suspended.status).toBe('suspended');
      expect(suspended.isOnline).toBe(false);
      expect(await kit.identity.users.getRoles(u.id)).not.toContain('pandit');
      expect(kit.verifier.claimWrites.at(-1)!.roles).not.toContain('pandit');

      const back = await kit.verification.adminTransition(
        admin,
        p.id,
        { action: 'reinstate' },
        kit.meta,
      );
      expect(back.status).toBe('approved');
      expect(back.isOnline).toBe(false);
      expect(await kit.identity.users.getRoles(u.id)).toContain('pandit');

      await kit.verification.adminTransition(
        admin,
        p.id,
        { action: 'deactivate', note: 'Left the platform' },
        kit.meta,
      );
      expect(await kit.identity.users.getRoles(u.id)).not.toContain('pandit');
      expect(
        await codeOf(
          kit.verification.adminTransition(admin, p.id, { action: 'reinstate' }, kit.meta),
        ),
      ).toBe('INVALID_TRANSITION');
    });

    it('404 for an unknown application', async () => {
      const kit = createPanditsKit();
      expect(
        await codeOf(
          kit.verification.adminTransition(
            kit.adminUser(),
            '00000000-0000-4000-8000-000000000000',
            { action: 'approve' },
            kit.meta,
          ),
        ),
      ).toBe('APPLICATION_NOT_FOUND');
    });
  });

  it('every (status, action) pair either follows the machine or answers INVALID_TRANSITION', async () => {
    const kit = createPanditsKit();
    const admin = kit.adminUser();
    for (const status of PANDIT_STATUSES) {
      for (const action of PANDIT_ACTIONS.filter((a) => a !== 'submit') as PanditAction[]) {
        const p = kit.mem.pandits.seed(kit.applicant().id, { status });
        let legal = true;
        try {
          planTransition(status, action);
        } catch {
          legal = false;
        }
        if (legal) continue; // legal paths are covered above (they need real fixtures)
        expect(
          await codeOf(
            kit.verification.adminTransition(
              admin,
              p.id,
              { action, note: 'x', scheduledAt: when(), meetUrl: MEET },
              kit.meta,
            ),
          ),
          `${status} + ${action}`,
        ).toBe('INVALID_TRANSITION');
        expect((await kit.mem.pandits.findById(p.id))!.status).toBe(status);
      }
    }
  });

  describe('atomicity and concurrency', () => {
    it('STATE_CHANGED when the status moved after it was read, and nothing is written', async () => {
      const kit = createPanditsKit();
      const admin = kit.adminUser();
      const p = await kit.submitted(kit.applicant().id);
      // Another admin got there first: wrap findById so the stale read is returned.
      const real = kit.mem.pandits.findById.bind(kit.mem.pandits);
      let first = true;
      kit.mem.pandits.findById = async (id: string) => {
        const rec = await real(id);
        if (first && rec) {
          first = false;
          const stale = { ...rec };
          await kit.verification.adminTransition(
            admin,
            id,
            { action: 'reject', note: 'Fraud' },
            kit.meta,
          );
          return stale;
        }
        return rec;
      };
      expect(
        await codeOf(
          kit.verification.adminTransition(
            admin,
            p.id,
            { action: 'request_changes', note: 'Blurry' },
            kit.meta,
          ),
        ),
      ).toBe('STATE_CHANGED');
      expect((await real(p.id))!.status).toBe('rejected');
      const actions = (await kit.mem.pandits.listEvents(p.id)).map((e) => e.action);
      expect(actions).not.toContain('request_changes');
    });

    it('a failing audit write rolls back the status, role and event (all or nothing)', async () => {
      const kit = createPanditsKit();
      const admin = kit.adminUser();
      const u = kit.applicant();
      const p = await kit.trial(u.id, admin);
      await completeTraining(kit, u.id);
      const eventsBefore = kit.mem.store.events.length;
      kit.identity.store.auditFault = new Error('audit table down');

      await expect(
        kit.verification.adminTransition(admin, p.id, { action: 'approve' }, kit.meta),
      ).rejects.toThrow('audit table down');

      expect((await kit.mem.pandits.findById(p.id))!.status).toBe('trial_puja');
      expect(await kit.identity.users.getRoles(u.id)).not.toContain('pandit');
      expect(kit.mem.store.events.length).toBe(eventsBefore);
      kit.identity.store.auditFault = null;
      expect(
        (await kit.verification.adminTransition(admin, p.id, { action: 'approve' }, kit.meta))
          .status,
      ).toBe('approved');
    });

    it('writes one redacted audit row per admin transition, none for the pandit’s own submit', async () => {
      const kit = createPanditsKit();
      const admin = kit.adminUser();
      const p = await kit.submitted(kit.applicant().id);
      expect(kit.identity.store.audit).toHaveLength(0);
      await kit.verification.adminTransition(
        admin,
        p.id,
        { action: 'reject', note: 'Mismatch, call me on +919876543210' },
        kit.meta,
      );
      expect(kit.identity.store.audit).toHaveLength(1);
      const row = kit.identity.store.audit[0]!;
      expect(row).toMatchObject({
        actorUserId: admin.id,
        action: 'pandit.reject',
        targetType: 'pandit',
        targetId: p.id,
        requestId: 'req-test',
        ip: '203.0.113.9',
        before: { status: 'documents_submitted' },
      });
      expect(JSON.stringify(row)).not.toContain('9876543210');
    });

    it('a Firebase failure after the commit does not fail the transition', async () => {
      const kit = createPanditsKit();
      const admin = kit.adminUser();
      const u = kit.applicant();
      const p = await kit.trial(u.id, admin);
      await completeTraining(kit, u.id);
      kit.verifier.setRoleClaims = () => Promise.reject(new Error('firebase down'));
      const approved = await kit.verification.adminTransition(
        admin,
        p.id,
        { action: 'approve' },
        kit.meta,
      );
      expect(approved.status).toBe('approved');
      expect(await kit.identity.users.getRoles(u.id)).toContain('pandit');
    });
  });
});
