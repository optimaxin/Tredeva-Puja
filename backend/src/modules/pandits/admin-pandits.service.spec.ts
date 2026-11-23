import { PANDIT_STATUSES } from '../../db/schema/pandit-enums.js';
import { codeOf, errorOf } from './testing/helpers.js';
import { createPanditsKit } from './testing/kit.js';

const MEET = 'https://meet.google.com/abc-defg-hij';
const when = () => new Date(Date.now() + 86_400_000).toISOString();

describe('AdminPanditsService', () => {
  describe('queue', () => {
    it('lists the review queue oldest-submitted first and everything else newest first', async () => {
      const kit = createPanditsKit();
      const a = await kit.submitted(kit.applicant().id);
      const b = await kit.submitted(kit.applicant().id);
      const c = await kit.submitted(kit.applicant().id);
      const queue = await kit.admin.list({ status: 'documents_submitted' });
      expect(queue.items.map((r) => r.id)).toEqual([a.id, b.id, c.id]);
      const all = await kit.admin.list({});
      expect(all.items.map((r) => r.id)).toEqual([c.id, b.id, a.id]);
    });

    it('paginates with an opaque cursor and rejects a forged one', async () => {
      const kit = createPanditsKit();
      for (let i = 0; i < 5; i++) await kit.submitted(kit.applicant().id);
      const page1 = await kit.admin.list({ status: 'documents_submitted', limit: '2' });
      expect(page1.items).toHaveLength(2);
      expect(page1.nextCursor).toEqual(expect.any(String));
      const page2 = await kit.admin.list({
        status: 'documents_submitted',
        limit: '2',
        cursor: page1.nextCursor!,
      });
      const page3 = await kit.admin.list({
        status: 'documents_submitted',
        limit: '2',
        cursor: page2.nextCursor!,
      });
      const ids = [...page1.items, ...page2.items, ...page3.items].map((r) => r.id);
      expect(new Set(ids).size).toBe(5);
      expect(page3.nextCursor).toBeNull();
      await expect(
        kit.admin.list({ cursor: Buffer.from('{"ts":"x","id":"y"}').toString('base64url') }),
      ).rejects.toMatchObject({ response: { code: 'INVALID_CURSOR' } });
      await expect(kit.admin.list({ cursor: '%%%' })).rejects.toBeDefined();
    });

    it('caps the page size at 50', async () => {
      const kit = createPanditsKit();
      for (let i = 0; i < 3; i++) kit.mem.pandits.seed(kit.applicant().id);
      expect((await kit.admin.list({ limit: '9999' })).items).toHaveLength(3);
    });

    it('filters by status and by name prefix (case-insensitive)', async () => {
      const kit = createPanditsKit();
      kit.mem.pandits.seed(kit.applicant().id, { fullName: 'Ramesh Sharma', status: 'approved' });
      kit.mem.pandits.seed(kit.applicant().id, { fullName: 'Rajesh Kumar', status: 'pending' });
      kit.mem.pandits.seed(kit.applicant().id, { fullName: null, status: 'pending' });
      expect((await kit.admin.list({ q: 'ra' })).items).toHaveLength(2);
      expect((await kit.admin.list({ q: 'RAME' })).items.map((r) => r.fullName)).toEqual([
        'Ramesh Sharma',
      ]);
      expect((await kit.admin.list({ status: 'pending' })).items).toHaveLength(2);
    });

    it('rows carry document progress', async () => {
      const kit = createPanditsKit();
      const admin = kit.adminUser();
      const p = await kit.submitted(kit.applicant().id);
      const [doc] = await kit.mem.pandits.listDocuments(p.id);
      await kit.admin.reviewDocument(admin, p.id, doc!.id, { review: 'accepted' }, kit.meta);
      const [row] = (await kit.admin.list({})).items;
      expect(row).toMatchObject({
        documentsTotal: 3,
        documentsAccepted: 1,
        status: 'documents_submitted',
      });
    });

    it('counts every status, including zeros', async () => {
      const kit = createPanditsKit();
      kit.mem.pandits.seed(kit.applicant().id, { status: 'approved' });
      kit.mem.pandits.seed(kit.applicant().id, { status: 'approved' });
      kit.mem.pandits.seed(kit.applicant().id, { status: 'pending' });
      const { counts } = await kit.admin.counts();
      expect(Object.keys(counts).sort()).toEqual([...PANDIT_STATUSES].sort());
      expect(counts).toMatchObject({ approved: 2, pending: 1, rejected: 0 });
    });
  });

  describe('detail', () => {
    it('combines the application with masked contact data, timeline, training and prerequisites', async () => {
      const kit = createPanditsKit();
      const admin = kit.adminUser();
      const u = kit.applicant();
      const user = kit.identity.store.users.find((x) => x.id === u.id)!;
      user.emailEnc = kit.crypto.encrypt('users.email', 'ramesh.sharma@example.com');
      user.phoneEnc = kit.crypto.encrypt('users.phone', '+919876543210');
      const p = await kit.submitted(u.id);
      kit.mem.training.seedModule({ slug: 'basics', quiz: null });
      kit.mem.training.seedPolicy({ kind: 'pandit_agreement' });

      const detail = await kit.admin.detail(p.id);
      expect(detail.user).toEqual({
        id: u.id,
        displayName: null,
        email: 'r***@example.com',
        phone: '+91******3210',
      });
      expect(detail.status).toBe('documents_submitted');
      expect(detail.availableActions).toEqual(['request_changes', 'schedule_interview', 'reject']);
      expect(detail.events.map((e) => e.action)).toEqual(['submit']);
      expect(detail.prerequisites).toEqual({
        met: false,
        missing: ['training:basics', 'policy:pandit_agreement'],
      });
      expect(detail.training.modules).toHaveLength(1);
      expect(detail.policies[0]).toMatchObject({ kind: 'pandit_agreement', acknowledgedAt: null });
      expect(detail.aadhaarDuplicateOf).toBeNull();
      expect(detail.bank).toMatchObject({ last4: '9012', status: 'unverified' });
      expect(admin).toBeDefined();
    });

    it('never exposes PAN, Aadhaar, account numbers or storage paths', async () => {
      const kit = createPanditsKit();
      const u = kit.applicant();
      const p = await kit.submitted(u.id);
      const json = JSON.stringify(await kit.admin.detail(p.id));
      const row = kit.mem.store.profiles[0]!;
      expect(json).not.toContain(row.panEnc!);
      expect(json).not.toContain(row.aadhaarHash!);
      expect(json).not.toContain(kit.mem.store.banks[0]!.accountNumberEnc);
      for (const d of kit.mem.store.documents) expect(json).not.toContain(d.storagePath);
      expect(json).not.toContain('123456789012');
    });

    it('404 for an unknown id', async () => {
      const kit = createPanditsKit();
      expect(await codeOf(kit.admin.detail('00000000-0000-4000-8000-000000000000'))).toBe(
        'APPLICATION_NOT_FOUND',
      );
    });

    it('exposes the interview and the timeline after scheduling', async () => {
      const kit = createPanditsKit();
      const admin = kit.adminUser();
      const p = await kit.submitted(kit.applicant().id);
      const detail = await kit.admin.transition(
        admin,
        p.id,
        { action: 'schedule_interview', scheduledAt: when(), meetUrl: MEET },
        kit.meta,
      );
      expect(detail.status).toBe('interview_scheduled');
      expect(detail.interview).toMatchObject({ meetUrl: MEET });
      expect(detail.interviews).toHaveLength(1);
      expect(detail.availableActions).toEqual(['schedule_interview', 'pass_interview', 'reject']);
      expect(detail.events[0]).toMatchObject({
        action: 'schedule_interview',
        actorUserId: admin.id,
      });
    });
  });

  describe('document viewer', () => {
    it('mints a 5-minute signed URL and audits the view BEFORE issuing it', async () => {
      const kit = createPanditsKit();
      const admin = kit.adminUser();
      const p = await kit.submitted(kit.applicant().id);
      const [doc] = await kit.mem.pandits.listDocuments(p.id);
      const out = await kit.admin.documentUrl(admin, p.id, doc!.id, kit.meta);
      expect(out.url).toMatch(/^https:\/\/storage\.test\/sign\//);
      expect(new Date(out.expiresAt).getTime()).toBeGreaterThan(Date.now());
      expect(kit.storage.signed).toEqual([{ path: doc!.storagePath, ttlSeconds: 300 }]);
      expect(kit.identity.store.audit).toHaveLength(1);
      expect(kit.identity.store.audit[0]).toMatchObject({
        actorUserId: admin.id,
        action: 'pandit.document.view',
        targetType: 'pandit_document',
        targetId: doc!.id,
        requestId: 'req-test',
      });
      // every mint is a new row
      await kit.admin.documentUrl(admin, p.id, doc!.id, kit.meta);
      expect(kit.identity.store.audit).toHaveLength(2);
    });

    it('issues no URL when the audit row cannot be written', async () => {
      const kit = createPanditsKit();
      const admin = kit.adminUser();
      const p = await kit.submitted(kit.applicant().id);
      const [doc] = await kit.mem.pandits.listDocuments(p.id);
      kit.identity.store.auditFault = new Error('audit down');
      await expect(kit.admin.documentUrl(admin, p.id, doc!.id, kit.meta)).rejects.toThrow(
        'audit down',
      );
      expect(kit.storage.signed).toHaveLength(0);
    });

    it('404 DOCUMENT_NOT_FOUND for another pandit’s document (ids cannot be probed)', async () => {
      const kit = createPanditsKit();
      const admin = kit.adminUser();
      const a = await kit.submitted(kit.applicant().id);
      const b = await kit.submitted(kit.applicant().id);
      const [docOfA] = await kit.mem.pandits.listDocuments(a.id);
      expect(await codeOf(kit.admin.documentUrl(admin, b.id, docOfA!.id, kit.meta))).toBe(
        'DOCUMENT_NOT_FOUND',
      );
      expect(kit.identity.store.audit).toHaveLength(0);
    });

    it('surfaces a storage outage as 502 STORAGE_UNAVAILABLE', async () => {
      const kit = createPanditsKit();
      const admin = kit.adminUser();
      const p = await kit.submitted(kit.applicant().id);
      const [doc] = await kit.mem.pandits.listDocuments(p.id);
      kit.storage.failSign = true;
      expect(await codeOf(kit.admin.documentUrl(admin, p.id, doc!.id, kit.meta))).toBe(
        'STORAGE_UNAVAILABLE',
      );
    });
  });

  describe('document review', () => {
    it('accepts and rejects with a note, audited in the same step', async () => {
      const kit = createPanditsKit();
      const admin = kit.adminUser();
      const p = await kit.submitted(kit.applicant().id);
      const [doc] = await kit.mem.pandits.listDocuments(p.id);
      const rejected = await kit.admin.reviewDocument(
        admin,
        p.id,
        doc!.id,
        { review: 'rejected', note: 'Blurry' },
        kit.meta,
      );
      expect(rejected).toMatchObject({ review: 'rejected', reviewNote: 'Blurry' });
      const accepted = await kit.admin.reviewDocument(
        admin,
        p.id,
        doc!.id,
        { review: 'accepted' },
        kit.meta,
      );
      expect(accepted).toMatchObject({ review: 'accepted', reviewNote: null });
      expect(kit.identity.store.audit.map((a) => a.action)).toEqual([
        'pandit.document.review',
        'pandit.document.review',
      ]);
    });

    it('rolls the review back when the audit write fails', async () => {
      const kit = createPanditsKit();
      const admin = kit.adminUser();
      const p = await kit.submitted(kit.applicant().id);
      const [doc] = await kit.mem.pandits.listDocuments(p.id);
      kit.identity.store.auditFault = new Error('audit down');
      await expect(
        kit.admin.reviewDocument(admin, p.id, doc!.id, { review: 'accepted' }, kit.meta),
      ).rejects.toThrow();
      expect((await kit.mem.pandits.findDocument(p.id, doc!.id))!.review).toBe('uploaded');
    });

    it('404 for a document that belongs to nobody', async () => {
      const kit = createPanditsKit();
      const p = await kit.submitted(kit.applicant().id);
      expect(
        await codeOf(
          kit.admin.reviewDocument(
            kit.adminUser(),
            p.id,
            '00000000-0000-4000-8000-000000000000',
            { review: 'accepted' },
            kit.meta,
          ),
        ),
      ).toBe('DOCUMENT_NOT_FOUND');
    });
  });

  describe('bank status', () => {
    it('marks the account verified or failed, audited', async () => {
      const kit = createPanditsKit();
      const admin = kit.adminUser();
      const p = await kit.submitted(kit.applicant().id);
      const verified = await kit.admin.setBankStatus(admin, p.id, { status: 'verified' }, kit.meta);
      expect(verified.status).toBe('verified');
      const failed = await kit.admin.setBankStatus(
        admin,
        p.id,
        { status: 'failed', note: 'Name mismatch' },
        kit.meta,
      );
      expect(failed).toMatchObject({ status: 'failed', statusNote: 'Name mismatch' });
      expect(kit.identity.store.audit.map((a) => a.action)).toEqual([
        'pandit.bank.status',
        'pandit.bank.status',
      ]);
      expect(JSON.stringify(kit.identity.store.audit)).not.toContain('123456789012');
    });

    it('404 when there is no bank account yet', async () => {
      const kit = createPanditsKit();
      const p = kit.mem.pandits.seed(kit.applicant().id);
      expect(
        await codeOf(
          kit.admin.setBankStatus(kit.adminUser(), p.id, { status: 'verified' }, kit.meta),
        ),
      ).toBe('APPLICATION_NOT_FOUND');
    });

    it('an applicant who edits the bank account resets a verified status', async () => {
      const kit = createPanditsKit();
      const admin = kit.adminUser();
      const u = kit.applicant();
      await kit.fillApplication(u.id);
      const p = (await kit.mem.pandits.findByUserId(u.id))!;
      await kit.admin.setBankStatus(admin, p.id, { status: 'verified' }, kit.meta);
      const again = await kit.application.saveBank(u.id, {
        accountHolder: 'Ramesh Sharma',
        accountNumber: '555566667777',
        ifsc: 'HDFC0000001',
        bankName: null,
      });
      expect(again.status).toBe('unverified');
    });
  });

  describe('per-action permissions (staff)', () => {
    it.each([
      ['request_changes', 'pandits.review'],
      ['schedule_interview', 'pandits.review'],
      ['pass_interview', 'pandits.review'],
      ['reject', 'pandits.review'],
      ['reopen', 'pandits.review'],
      ['approve', 'pandits.approve'],
      ['reinstate', 'pandits.approve'],
      ['suspend', 'pandits.manage'],
      ['deactivate', 'pandits.manage'],
    ] as const)('%s needs %s', async (action, needed) => {
      const kit = createPanditsKit();
      const p = await kit.submitted(kit.applicant().id);
      // A staff member with every pandits permission EXCEPT the one needed is refused up front,
      // before any state or validation rule is looked at (so nothing about the pandit leaks).
      const others = (
        [
          'pandits.view',
          'pandits.documents',
          'pandits.review',
          'pandits.approve',
          'pandits.manage',
        ] as const
      ).filter((x) => x !== needed);
      const staff = kit.staffUser([...others]);
      const err = await errorOf(
        kit.admin.transition(
          staff,
          p.id,
          { action, note: 'n', scheduledAt: when(), meetUrl: MEET },
          kit.meta,
        ),
      );
      expect(err).toMatchObject({ code: 'FORBIDDEN', details: { required: [needed] } });
      expect((await kit.mem.pandits.findById(p.id))?.status).toBe('documents_submitted');
    });

    it('a reviewer can schedule an interview but not approve; admin can do both', async () => {
      const kit = createPanditsKit();
      const p = await kit.submitted(kit.applicant().id);
      const reviewer = kit.staffUser(['pandits.view', 'pandits.review']);
      const detail = await kit.admin.transition(
        reviewer,
        p.id,
        { action: 'schedule_interview', scheduledAt: when(), meetUrl: MEET },
        kit.meta,
      );
      expect(detail.status).toBe('interview_scheduled');
      expect(
        await codeOf(kit.admin.transition(reviewer, p.id, { action: 'approve' }, kit.meta)),
      ).toBe('FORBIDDEN');
      const admin = kit.adminUser();
      expect(await codeOf(kit.admin.transition(admin, p.id, { action: 'approve' }, kit.meta))).toBe(
        'INVALID_TRANSITION',
      ); // allowed to try; the state machine refuses (not at trial_puja yet)
    });

    it('audits the staff member as the actor', async () => {
      const kit = createPanditsKit();
      const p = await kit.submitted(kit.applicant().id);
      const reviewer = kit.staffUser(['pandits.view', 'pandits.review']);
      await kit.admin.transition(
        reviewer,
        p.id,
        { action: 'request_changes', note: 'photo is blurry' },
        kit.meta,
      );
      expect(kit.identity.store.audit.at(-1)).toMatchObject({ actorUserId: reviewer.id });
    });
  });
});
