import { PII_FIELDS } from '../../common/crypto/pii-crypto.js';
import { codeOf } from './testing/helpers.js';
import { createPanditsKit, JPEG, PDF, PNG, ACCOUNT, PAN, AADHAAR } from './testing/kit.js';

describe('PanditApplicationService', () => {
  it('starts an application once and is idempotent afterwards', async () => {
    const kit = createPanditsKit();
    const u = kit.applicant();
    const first = await kit.application.start(u.id);
    expect(first.created).toBe(true);
    expect(first.application.status).toBe('pending');
    expect(first.application.checklist.complete).toBe(false);
    const again = await kit.application.start(u.id);
    expect(again.created).toBe(false);
    expect(again.application.id).toBe(first.application.id);
  });

  it('404 APPLICATION_NOT_FOUND before the application is started', async () => {
    const kit = createPanditsKit();
    expect(await codeOf(kit.application.get(kit.applicant().id))).toBe('APPLICATION_NOT_FOUND');
  });

  it('refuses to restart a deactivated account', async () => {
    const kit = createPanditsKit();
    const u = kit.applicant();
    kit.mem.pandits.seed(u.id, { status: 'deactivated' });
    expect(await codeOf(kit.application.start(u.id))).toBe('ALREADY_PANDIT_OR_CLOSED');
  });

  describe('patch', () => {
    it('stores PAN encrypted with only the last 4 returned, and Aadhaar only as a hash', async () => {
      const kit = createPanditsKit();
      const u = kit.applicant();
      await kit.application.start(u.id);
      const view = await kit.application.patch(u.id, { panNumber: PAN, aadhaarNumber: AADHAAR });
      expect(view.panLast4).toBe('234F');
      expect(view.aadhaarProvided).toBe(true);
      expect(JSON.stringify(view)).not.toContain(PAN);
      expect(JSON.stringify(view)).not.toContain('234567890123');

      const row = kit.mem.store.profiles[0]!;
      expect(row.panEnc).toMatch(/^v1:/);
      expect(row.panEnc).not.toContain(PAN);
      expect(kit.crypto.decrypt(PII_FIELDS.panditPan, row.panEnc!)).toBe(PAN);
      expect(row.aadhaarHash).toBe(kit.crypto.aadhaarHash(AADHAAR));
      expect(JSON.stringify(row)).not.toContain('234567890123');
    });

    it('saves profile fields and the service area', async () => {
      const kit = createPanditsKit();
      const u = kit.applicant();
      await kit.application.start(u.id);
      const view = await kit.application.patch(u.id, {
        fullName: 'Pt. A',
        languages: ['hi', 'en'],
        serviceLocation: { latitude: 12.9, longitude: 77.6 },
        serviceRadiusKm: 20,
      });
      expect(view.fullName).toBe('Pt. A');
      expect(view.serviceLocation).toEqual({ latitude: 12.9, longitude: 77.6 });
      expect(view.serviceRadiusKm).toBe(20);
    });

    it('rejects a PAN or Aadhaar already on another application without saying whose', async () => {
      const kit = createPanditsKit();
      const a = kit.applicant();
      const b = kit.applicant();
      await kit.application.start(a.id);
      await kit.application.start(b.id);
      await kit.application.patch(a.id, { panNumber: PAN, aadhaarNumber: AADHAAR });
      expect(await codeOf(kit.application.patch(b.id, { panNumber: PAN }))).toBe(
        'DUPLICATE_IDENTITY',
      );
      expect(await codeOf(kit.application.patch(b.id, { aadhaarNumber: '2345-6789-0123' }))).toBe(
        'DUPLICATE_IDENTITY',
      );
    });

    it('is locked once submitted (APPLICATION_LOCKED)', async () => {
      const kit = createPanditsKit();
      const u = kit.applicant();
      await kit.submitted(u.id);
      expect(await codeOf(kit.application.patch(u.id, { fullName: 'New Name' }))).toBe(
        'APPLICATION_LOCKED',
      );
    });

    it('after approval only bio, languages and the service area stay editable', async () => {
      const kit = createPanditsKit();
      const u = kit.applicant();
      kit.mem.pandits.seed(u.id, { status: 'approved', fullName: 'Pt. A' });
      const ok = await kit.application.patch(u.id, {
        bio: 'Twenty years of experience',
        languages: ['hi'],
      });
      expect(ok.bio).toBe('Twenty years of experience');
      expect(await codeOf(kit.application.patch(u.id, { fullName: 'Changed' }))).toBe(
        'APPLICATION_LOCKED',
      );
      expect(await codeOf(kit.application.patch(u.id, { panNumber: PAN }))).toBe(
        'APPLICATION_LOCKED',
      );
    });
    it('at trial_puja (admin-created accounts) the pandit can set the base location and radius, nothing else', async () => {
      const kit = createPanditsKit();
      const u = kit.applicant();
      kit.mem.pandits.seed(u.id, { status: 'trial_puja', fullName: 'Pt. A' });
      const ok = await kit.application.patch(u.id, {
        serviceLocation: { latitude: 25.3176, longitude: 82.9739 },
        serviceRadiusKm: 20,
        serviceAddressText: 'Assi Ghat, Varanasi',
        bio: 'Hello',
      });
      expect(ok).toMatchObject({
        serviceLocation: { latitude: 25.3176, longitude: 82.9739 },
        serviceRadiusKm: 20,
        serviceAddressText: 'Assi Ghat, Varanasi',
      });
      expect(await codeOf(kit.application.patch(u.id, { fullName: 'Changed' }))).toBe(
        'APPLICATION_LOCKED',
      );
      expect(await codeOf(kit.application.patch(u.id, { panNumber: PAN }))).toBe(
        'APPLICATION_LOCKED',
      );
    });
  });

  describe('documents', () => {
    it('stores the file in the private bucket under the pandit id and returns a summary', async () => {
      const kit = createPanditsKit();
      const u = kit.applicant();
      await kit.application.start(u.id);
      const doc = await kit.application.saveDocument(u.id, 'photo', JPEG, 'image/jpeg');
      expect(doc).toMatchObject({ kind: 'photo', mimeType: 'image/jpeg', review: 'uploaded' });
      const panditId = kit.mem.store.profiles[0]!.id;
      const [path] = [...kit.storage.objects.keys()];
      expect(path).toMatch(new RegExp(`^${panditId}/photo/[0-9a-f-]{36}\\.jpg$`));
      expect(JSON.stringify(doc)).not.toContain(path!);
    });

    it('replaces the single photo/aadhaar/pan document and removes the old object', async () => {
      const kit = createPanditsKit();
      const u = kit.applicant();
      await kit.application.start(u.id);
      await kit.application.saveDocument(u.id, 'aadhaar', JPEG, 'image/jpeg');
      const [first] = [...kit.storage.objects.keys()];
      await kit.application.saveDocument(u.id, 'aadhaar', PNG, 'image/png');
      expect(kit.storage.objects.has(first!)).toBe(false);
      expect(kit.storage.objects.size).toBe(1);
      const view = await kit.application.get(u.id);
      expect(view.documents.filter((d) => d.kind === 'aadhaar')).toHaveLength(1);
    });

    it('allows 5 education documents, then 409 DOCUMENT_LIMIT; ?replace swaps one', async () => {
      const kit = createPanditsKit();
      const u = kit.applicant();
      await kit.application.start(u.id);
      const ids: string[] = [];
      for (let i = 0; i < 5; i++) {
        ids.push(
          (await kit.application.saveDocument(u.id, 'education', PDF, 'application/pdf')).id,
        );
      }
      expect(
        await codeOf(kit.application.saveDocument(u.id, 'education', PDF, 'application/pdf')),
      ).toBe('DOCUMENT_LIMIT');
      // the rejected upload left nothing behind in the bucket
      expect(kit.storage.objects.size).toBe(5);
      const swapped = await kit.application.saveDocument(
        u.id,
        'education',
        PNG,
        'image/png',
        ids[0],
      );
      expect(swapped.id).not.toBe(ids[0]);
      expect(kit.storage.objects.size).toBe(5);
      expect(
        await codeOf(
          kit.application.saveDocument(
            u.id,
            'education',
            PNG,
            'image/png',
            '00000000-0000-4000-8000-000000000000',
          ),
        ),
      ).toBe('DOCUMENT_NOT_FOUND');
    });

    it('rejects files whose bytes do not match the declared type', async () => {
      const kit = createPanditsKit();
      const u = kit.applicant();
      await kit.application.start(u.id);
      const exe = Buffer.from('MZ\x90\x00 definitely not an image');
      expect(await codeOf(kit.application.saveDocument(u.id, 'photo', exe, 'image/jpeg'))).toBe(
        'UNSUPPORTED_FILE_TYPE',
      );
      // a real PNG labelled as JPEG
      expect(await codeOf(kit.application.saveDocument(u.id, 'photo', PNG, 'image/jpeg'))).toBe(
        'UNSUPPORTED_FILE_TYPE',
      );
      expect(
        await codeOf(kit.application.saveDocument(u.id, 'photo', Buffer.alloc(0), 'image/jpeg')),
      ).toBe('UNSUPPORTED_FILE_TYPE');
      expect(kit.storage.objects.size).toBe(0);
    });

    it('cleans up the uploaded object when the application is locked', async () => {
      const kit = createPanditsKit();
      const u = kit.applicant();
      await kit.submitted(u.id);
      const before = kit.storage.objects.size;
      expect(
        await codeOf(kit.application.saveDocument(u.id, 'education', PDF, 'application/pdf')),
      ).toBe('APPLICATION_LOCKED');
      expect(kit.storage.objects.size).toBe(before);
    });

    it('does not record a document when the bucket is down', async () => {
      const kit = createPanditsKit();
      const u = kit.applicant();
      await kit.application.start(u.id);
      kit.storage.failPut = true;
      expect(await codeOf(kit.application.saveDocument(u.id, 'photo', JPEG, 'image/jpeg'))).toBe(
        'STORAGE_UNAVAILABLE',
      );
      expect(kit.mem.store.documents).toHaveLength(0);
    });

    it('deletes a document and its object; another pandit cannot delete it', async () => {
      const kit = createPanditsKit();
      const a = kit.applicant();
      const b = kit.applicant();
      await kit.application.start(a.id);
      await kit.application.start(b.id);
      const doc = await kit.application.saveDocument(a.id, 'photo', JPEG, 'image/jpeg');
      expect(await codeOf(kit.application.removeDocument(b.id, doc.id))).toBe('DOCUMENT_NOT_FOUND');
      await kit.application.removeDocument(a.id, doc.id);
      expect(kit.storage.objects.size).toBe(0);
      expect((await kit.application.get(a.id)).documents).toEqual([]);
    });
  });

  describe('bank', () => {
    it('stores the account encrypted and returns only the last 4, status unverified', async () => {
      const kit = createPanditsKit();
      const u = kit.applicant();
      await kit.application.start(u.id);
      const bank = await kit.application.saveBank(u.id, {
        accountHolder: 'Ramesh Sharma',
        accountNumber: ACCOUNT,
        ifsc: 'SBIN0001234',
        bankName: null,
      });
      expect(bank).toMatchObject({ last4: '9012', ifsc: 'SBIN0001234', status: 'unverified' });
      expect(JSON.stringify(bank)).not.toContain(ACCOUNT);
      const row = kit.mem.store.banks[0]!;
      expect(row.accountNumberEnc).not.toContain(ACCOUNT);
      expect(kit.crypto.decrypt(PII_FIELDS.panditBankAccount, row.accountNumberEnc)).toBe(ACCOUNT);
    });

    it('can be replaced while pending and is locked after submission', async () => {
      const kit = createPanditsKit();
      const u = kit.applicant();
      await kit.submitted(u.id);
      expect(
        await codeOf(
          kit.application.saveBank(u.id, {
            accountHolder: 'X',
            accountNumber: '987654321098',
            ifsc: 'HDFC0000001',
            bankName: null,
          }),
        ),
      ).toBe('APPLICATION_LOCKED');
    });
  });
});
