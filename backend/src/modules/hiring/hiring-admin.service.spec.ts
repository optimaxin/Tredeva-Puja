import { describe, expect, it } from 'vitest';
import { codeOf, errorOf } from '../pandits/testing/helpers.js';
import { AFTER_TOMORROW, createHiringKit, MEET } from './testing/kit.js';

describe('HiringAdminService: queue and detail', () => {
  it('lists submitted applications oldest first, hides drafts, finds by reference code or name', async () => {
    const kit = createHiringKit();
    const admin = kit.adminUser();
    await kit.draft(); // an abandoned draft must not clutter the queue
    const first = await kit.submitted();
    const second = await kit.submitted();
    const queue = await kit.admin.list({ status: 'submitted' });
    expect(queue.items.map((i) => i.id)).toEqual([first.record.id, second.record.id]);
    const all = await kit.admin.list({});
    expect(all.items).toHaveLength(2);
    expect((await kit.admin.list({ status: 'draft' })).items).toHaveLength(1);
    expect((await kit.admin.list({ q: first.referenceCode })).items.map((i) => i.id)).toEqual([
      first.record.id,
    ]);
    expect((await kit.admin.list({ q: 'pt. ram' })).items).toHaveLength(2);
    expect((await kit.admin.list({ q: 'zzz' })).items).toHaveLength(0);
    const row = queue.items[0]!;
    expect(row).toMatchObject({
      documentsTotal: 3,
      documentsAccepted: 0,
      referenceCode: first.referenceCode,
    });
    expect(admin.id).toBeTruthy();
  });

  it('pages with a cursor', async () => {
    const kit = createHiringKit();
    for (let i = 0; i < 3; i++) await kit.submitted();
    const p1 = await kit.admin.list({ limit: '2' });
    expect(p1.items).toHaveLength(2);
    expect(p1.nextCursor).not.toBeNull();
    const p2 = await kit.admin.list({ limit: '2', cursor: p1.nextCursor! });
    expect(p2.items).toHaveLength(1);
    expect(p2.nextCursor).toBeNull();
    expect(await codeOf(kit.admin.list({ cursor: 'garbage' }))).toBe('INVALID_CURSOR');
  });

  it('counts per status', async () => {
    const kit = createHiringKit();
    await kit.draft();
    await kit.submitted();
    const { counts } = await kit.admin.counts();
    expect(counts).toMatchObject({ draft: 1, submitted: 1, passed: 0 });
  });

  it('the detail masks phone and email, and only hiring.accounts callers get the real email suggestion', async () => {
    const kit = createHiringKit();
    const root = kit.adminUser();
    const reviewer = kit.staffUser(['hiring.view', 'hiring.review']);
    const clerk = kit.staffUser(['hiring.view', 'hiring.accounts']);
    const s = await kit.submitted({ email: 'ramesh.sharma@example.com' });

    const asReviewer = await kit.admin.detail(reviewer, s.record.id);
    expect(asReviewer.phone).toBe('+91******3210');
    expect(asReviewer.email).toBe('r***@example.com');
    expect(asReviewer.loginEmailSuggestion).toBeNull();
    expect(JSON.stringify(asReviewer)).not.toContain('ramesh.sharma@example.com');
    expect(JSON.stringify(asReviewer)).not.toContain('9876543210');

    for (const actor of [clerk, root]) {
      const d = await kit.admin.detail(actor, s.record.id);
      expect(d.loginEmailSuggestion).toBe('ramesh.sharma@example.com');
      expect(d.email).toBe('r***@example.com');
    }
    expect(asReviewer).toMatchObject({
      aadhaarDuplicate: false,
      userId: null,
      availableActions: ['request_changes', 'schedule_interview', 'reject'],
    });
    expect(asReviewer.events.map((e) => e.action)).toEqual(['submit']);
  });

  it('loginEmailSuggestion is the applicant email (always present: email is mandatory)', async () => {
    const kit = createHiringKit();
    const root = kit.adminUser();
    const s = await kit.submitted({ email: 'pandit@example.com' });
    expect((await kit.admin.detail(root, s.record.id)).loginEmailSuggestion).toBe(
      'pandit@example.com',
    );
  });

  it('404 for an unknown application', async () => {
    const kit = createHiringKit();
    expect(
      await codeOf(kit.admin.detail(kit.adminUser(), '00000000-0000-4000-8000-000000000000')),
    ).toBe('APPLICATION_NOT_FOUND');
  });
});

describe('HiringAdminService: documents', () => {
  it('audits the view BEFORE issuing a 5-minute URL, and issues nothing if the audit fails', async () => {
    const kit = createHiringKit();
    const root = kit.adminUser();
    const s = await kit.submitted();
    const doc = (await kit.mem.hiring.listDocuments(s.record.id))[0]!;
    const out = await kit.admin.documentUrl(root, s.record.id, doc.id, kit.meta);
    expect(out.url).toContain('https://storage.test/');
    expect(kit.storage.signed[0]!.ttlSeconds).toBe(300);
    expect(kit.identity.store.audit.at(-1)).toMatchObject({
      action: 'hiring.document.view',
      targetId: doc.id,
      actorUserId: root.id,
    });

    kit.identity.store.auditFault = new Error('audit down');
    const before = kit.storage.signed.length;
    await expect(kit.admin.documentUrl(root, s.record.id, doc.id, kit.meta)).rejects.toThrow(
      'audit down',
    );
    expect(kit.storage.signed.length).toBe(before);
  });

  it("will not mint a URL for another application's document", async () => {
    const kit = createHiringKit();
    const root = kit.adminUser();
    const a = await kit.submitted();
    const b = await kit.submitted();
    const docOfB = (await kit.mem.hiring.listDocuments(b.record.id))[0]!;
    expect(await codeOf(kit.admin.documentUrl(root, a.record.id, docOfB.id, kit.meta))).toBe(
      'DOCUMENT_NOT_FOUND',
    );
  });

  it('reviews a document with an audit row in the same transaction (no note text in it)', async () => {
    const kit = createHiringKit();
    const root = kit.adminUser();
    const s = await kit.submitted();
    const doc = (await kit.mem.hiring.listDocuments(s.record.id))[0]!;
    const out = await kit.admin.reviewDocument(
      root,
      s.record.id,
      doc.id,
      { review: 'rejected', note: 'blurry, call 9876543210' },
      kit.meta,
    );
    expect(out).toMatchObject({ review: 'rejected', reviewNote: 'blurry, call 9876543210' });
    const row = kit.identity.store.audit.at(-1)!;
    expect(row.action).toBe('hiring.document.review');
    expect(JSON.stringify(row)).not.toContain('9876543210');

    kit.identity.store.auditFault = new Error('audit down');
    await expect(
      kit.admin.reviewDocument(root, s.record.id, doc.id, { review: 'accepted' }, kit.meta),
    ).rejects.toThrow();
    kit.identity.store.auditFault = null;
    expect((await kit.mem.hiring.findDocument(s.record.id, doc.id))!.review).toBe('rejected'); // rolled back
  });
});

describe('Hiring transitions (admin)', () => {
  it('walks submitted -> interview -> passed with events, and closes the interview', async () => {
    const kit = createHiringKit();
    const root = kit.adminUser();
    const s = await kit.submitted();
    const when = AFTER_TOMORROW();
    const scheduled = await kit.admin.transition(
      root,
      s.record.id,
      { action: 'schedule_interview', scheduledAt: when, meetUrl: MEET },
      kit.meta,
    );
    expect(scheduled.status).toBe('interview_scheduled');
    expect(scheduled.interview).toEqual({ scheduledAt: when, meetUrl: MEET });
    const passed = await kit.admin.transition(
      root,
      s.record.id,
      { action: 'pass', note: 'great' },
      kit.meta,
    );
    expect(passed.status).toBe('passed');
    expect(passed.interview).toBeNull();
    expect(passed.interviews[0]).toMatchObject({ outcome: 'passed' });
    expect(passed.events.map((e) => e.action)).toEqual(['pass', 'schedule_interview', 'submit']);
    expect(passed.availableActions).toEqual(['reject', 'create_account']);
  });

  it('re-scheduling keeps the status and updates the one open interview', async () => {
    const kit = createHiringKit();
    const root = kit.adminUser();
    const s = await kit.submitted();
    await kit.admin.transition(
      root,
      s.record.id,
      { action: 'schedule_interview', scheduledAt: AFTER_TOMORROW(), meetUrl: MEET },
      kit.meta,
    );
    const later = new Date(Date.now() + 5 * 86_400_000).toISOString();
    const out = await kit.admin.transition(
      root,
      s.record.id,
      { action: 'schedule_interview', scheduledAt: later, meetUrl: 'https://meet.google.com/new' },
      kit.meta,
    );
    expect(out.status).toBe('interview_scheduled');
    expect(out.interviews).toHaveLength(1);
    expect(out.interviews[0]).toMatchObject({
      scheduledAt: later,
      meetUrl: 'https://meet.google.com/new',
    });
  });

  it('validates input before state: notes, interview time and link', async () => {
    const kit = createHiringKit();
    const root = kit.adminUser();
    const s = await kit.submitted();
    for (const action of ['reject', 'request_changes'] as const) {
      expect(await codeOf(kit.admin.transition(root, s.record.id, { action }, kit.meta))).toBe(
        'VALIDATION_ERROR',
      );
    }
    const past = new Date(Date.now() - 1000).toISOString();
    expect(
      await codeOf(
        kit.admin.transition(
          root,
          s.record.id,
          { action: 'schedule_interview', scheduledAt: past, meetUrl: MEET },
          kit.meta,
        ),
      ),
    ).toBe('VALIDATION_ERROR');
    expect(
      await codeOf(
        kit.admin.transition(
          root,
          s.record.id,
          {
            action: 'schedule_interview',
            scheduledAt: AFTER_TOMORROW(),
            meetUrl: 'http://insecure',
          },
          kit.meta,
        ),
      ),
    ).toBe('VALIDATION_ERROR');
    expect(
      await codeOf(
        kit.admin.transition(
          root,
          s.record.id,
          { action: 'schedule_interview', meetUrl: MEET },
          kit.meta,
        ),
      ),
    ).toBe('VALIDATION_ERROR');
  });

  it('illegal transitions are 409 INVALID_TRANSITION with from/action', async () => {
    const kit = createHiringKit();
    const root = kit.adminUser();
    const s = await kit.submitted();
    const err = await errorOf(
      kit.admin.transition(root, s.record.id, { action: 'pass' }, kit.meta),
    );
    expect(err).toMatchObject({
      code: 'INVALID_TRANSITION',
      details: { from: 'submitted', action: 'pass' },
    });
    const draft = await kit.draft();
    expect(
      await codeOf(
        kit.admin.transition(root, draft.record.id, { action: 'reject', note: 'x' }, kit.meta),
      ),
    ).toBe('INVALID_TRANSITION');
  });

  it('reject closes an open interview as failed; reopen returns the application to the queue', async () => {
    const kit = createHiringKit();
    const root = kit.adminUser();
    const s = await kit.submitted();
    await kit.admin.transition(
      root,
      s.record.id,
      { action: 'schedule_interview', scheduledAt: AFTER_TOMORROW(), meetUrl: MEET },
      kit.meta,
    );
    const rejected = await kit.admin.transition(
      root,
      s.record.id,
      { action: 'reject', note: 'not suitable' },
      kit.meta,
    );
    expect(rejected.status).toBe('rejected');
    expect(rejected.reviewNote).toBe('not suitable');
    expect(rejected.interviews[0]!.outcome).toBe('failed');
    expect(rejected.availableActions).toEqual(['reopen']);
    const reopened = await kit.admin.transition(
      root,
      s.record.id,
      { action: 'reopen', note: 'second look' },
      kit.meta,
    );
    expect(reopened.status).toBe('submitted');
    expect(reopened.reviewNote).toBe('second look');
  });

  it('writes the audit row in the same transaction, without the note text', async () => {
    const kit = createHiringKit();
    const root = kit.adminUser();
    const s = await kit.submitted();
    await kit.admin.transition(
      root,
      s.record.id,
      { action: 'request_changes', note: 'call me on 9876543210 or a@b.com' },
      kit.meta,
    );
    const row = kit.identity.store.audit.at(-1)!;
    expect(row).toMatchObject({
      action: 'hiring.request_changes',
      targetType: 'hiring_application',
      targetId: s.record.id,
      actorUserId: root.id,
    });
    expect(JSON.stringify(row)).not.toContain('9876543210');
    expect(JSON.stringify(row)).not.toContain('a@b.com');
    expect((row.after as { hasNote: boolean }).hasNote).toBe(true);
    // the note itself lives in the status event
    expect((await kit.mem.hiring.listEvents(s.record.id))[0]!.note).toContain('9876543210');
  });

  it('a failing audit insert rolls the whole transition back', async () => {
    const kit = createHiringKit();
    const root = kit.adminUser();
    const s = await kit.submitted();
    kit.identity.store.auditFault = new Error('audit down');
    await expect(
      kit.admin.transition(root, s.record.id, { action: 'reject', note: 'x' }, kit.meta),
    ).rejects.toThrow('audit down');
    kit.identity.store.auditFault = null;
    expect((await kit.mem.hiring.findById(s.record.id))!.status).toBe('submitted');
    expect((await kit.mem.hiring.listEvents(s.record.id)).map((e) => e.action)).toEqual(['submit']);
  });

  it('a concurrent change is 409 STATE_CHANGED', async () => {
    const kit = createHiringKit();
    const root = kit.adminUser();
    const s = await kit.submitted();
    const realFind = kit.mem.hiring.findById.bind(kit.mem.hiring);
    // The admin read the application as `submitted`, then somebody else rejected it.
    kit.mem.hiring.findById = async (id) => {
      const rec = await realFind(id);
      kit.mem.store.applications.find((a) => a.id === id)!.status = 'rejected';
      return rec;
    };
    expect(
      await codeOf(
        kit.admin.transition(root, s.record.id, { action: 'request_changes', note: 'x' }, kit.meta),
      ),
    ).toBe('STATE_CHANGED');
  });

  it('unknown application is 404', async () => {
    const kit = createHiringKit();
    expect(
      await codeOf(
        kit.admin.transition(
          kit.adminUser(),
          '00000000-0000-4000-8000-000000000000',
          { action: 'pass' },
          kit.meta,
        ),
      ),
    ).toBe('APPLICATION_NOT_FOUND');
  });
});
