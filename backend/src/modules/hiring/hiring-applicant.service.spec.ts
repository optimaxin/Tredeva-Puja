import { describe, expect, it } from 'vitest';
import { codeOf, errorOf } from '../pandits/testing/helpers.js';
import { JPEG, PDF, PNG } from '../pandits/testing/kit.js';
import { MAX_DOCUMENT_BYTES } from '../pandits/constants.js';
import type { CaptchaVerifier } from './captcha.js';
import { patchHiringSchema } from './dto/schemas.js';
import { ReferenceCodeTakenError } from './repositories/hiring.repository.js';
import { HIRING_TOKEN_HEADER } from './constants.js';
import { createHiringKit, IP, nextIdentity } from './testing/kit.js';

describe('HiringApplicantService: drafts', () => {
  it('creates a draft, returns the token once and stores only its sha256', async () => {
    const kit = createHiringKit();
    const created = await kit.applicant.createDraft({}, IP);
    expect(created.referenceCode).toMatch(/^TP-[A-HJ-NP-Z2-9]{6}$/);
    expect(created.accessToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const stored = kit.mem.store.applications[0]!;
    expect(stored.accessTokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(stored)).not.toContain(created.accessToken);
    expect((await kit.applicant.authenticate(created.accessToken))?.id).toBe(created.id);
    expect(stored.status).toBe('draft');
  });

  it('rejects malformed, unknown and missing tokens the same way (null)', async () => {
    const kit = createHiringKit();
    await kit.draft();
    expect(await kit.applicant.authenticate(undefined)).toBeNull();
    expect(await kit.applicant.authenticate('short')).toBeNull();
    expect(await kit.applicant.authenticate('A'.repeat(43))).toBeNull();
  });

  it('a filled honeypot gets a fake success and nothing is stored', async () => {
    const kit = createHiringKit();
    const fake = await kit.applicant.createDraft({ website: 'http://spam.example' }, IP);
    expect(fake.referenceCode).toMatch(/^TP-/);
    expect(kit.mem.store.applications).toHaveLength(0);
    expect(await kit.applicant.authenticate(fake.accessToken)).toBeNull();
  });

  it('with a captcha enabled, a failed or missing challenge is 400 CAPTCHA_FAILED', async () => {
    let seen: { token: string | undefined; ip: string | null } | null = null;
    const captcha: CaptchaVerifier = {
      isEnabled: () => true,
      verify: (token, ip) => {
        seen = { token, ip };
        return Promise.resolve(token === 'good');
      },
    };
    const kit = createHiringKit({ captcha });
    expect(await codeOf(kit.applicant.createDraft({}, IP))).toBe('CAPTCHA_FAILED');
    expect(await codeOf(kit.applicant.createDraft({ turnstileToken: 'bad' }, IP))).toBe(
      'CAPTCHA_FAILED',
    );
    expect(kit.mem.store.applications).toHaveLength(0);
    const ok = await kit.applicant.createDraft({ turnstileToken: 'good' }, IP);
    expect(ok.id).toBeTruthy();
    expect(seen).toEqual({ token: 'good', ip: IP });
  });

  it('retries a colliding reference code, and gives up on any other error', async () => {
    const kit = createHiringKit();
    const original = kit.mem.hiring.create.bind(kit.mem.hiring);
    let calls = 0;
    kit.mem.hiring.create = (input) => {
      calls += 1;
      return calls < 3 ? Promise.reject(new ReferenceCodeTakenError()) : original(input);
    };
    const created = await kit.applicant.createDraft({}, IP);
    expect(calls).toBe(3);
    expect(created.id).toBeTruthy();
    kit.mem.hiring.create = () => Promise.reject(new Error('db down'));
    await expect(kit.applicant.createDraft({}, IP)).rejects.toThrow('db down');
  });
});

describe('HiringApplicantService: saving the application', () => {
  it('normalises the phone, encrypts phone/email/PAN, hashes Aadhaar and never stores the number', async () => {
    const kit = createHiringKit();
    const { record } = await kit.draft();
    const aadhaar = '2345 6789 0123';
    const view = await kit.applicant.patch(
      record,
      patchHiringSchema.parse({
        phone: '98765 43210',
        email: 'Ramesh@Example.com',
        panNumber: 'abcde1234f',
        aadhaarNumber: aadhaar,
        consent: true,
      }),
      IP,
    );
    expect(view.phone).toBe('+919876543210');
    expect(view.email).toBe('ramesh@example.com');
    expect(view.panLast4).toBe('234F');
    expect(view.aadhaarProvided).toBe(true);
    expect(view.consentAcceptedAt).not.toBeNull();
    const stored = JSON.stringify(kit.mem.store.applications[0]);
    for (const secret of [
      '+919876543210',
      'ramesh@example.com',
      'ABCDE1234F',
      '234567890123',
      aadhaar,
    ]) {
      expect(stored).not.toContain(secret);
    }
    expect(JSON.stringify(view)).not.toContain('ABCDE1234F');
    expect(kit.mem.store.applications[0]!.consentIp).toBe(IP);
    expect(kit.mem.store.applications[0]!.phoneHash).toBe(kit.crypto.phoneHash('+919876543210'));
  });

  it('a draft shows what is still missing; filling everything completes the checklist', async () => {
    const kit = createHiringKit();
    const { record } = await kit.draft();
    const empty = await kit.applicant.get(record);
    expect(empty.checklist.complete).toBe(false);
    expect(empty.checklist.missing).toEqual([
      'fullName',
      'phone',
      'email',
      'dateOfBirth',
      'gender',
      'photo',
      'aadhaar',
      'pan',
      'education',
      'experience',
      'specializations',
      'languages',
      'travel',
      'schedule',
      'consent',
    ]);
    const filled = await kit.fill(record);
    expect((await kit.applicant.get(filled)).checklist).toEqual({ complete: true, missing: [] });
  });

  it('email is mandatory: a complete application without it cannot be submitted', async () => {
    const kit = createHiringKit();
    const { record } = await kit.draft();
    const filled = await kit.fill(record);
    // Everything else complete; strip only the email the way a stale/legacy row would look.
    await kit.mem.hiring.update(filled.id, { emailEnc: null, emailHash: null }, ['draft']);
    const fresh = (await kit.mem.hiring.findById(filled.id))!;
    expect((await kit.applicant.get(fresh)).checklist.missing).toEqual(['email']);
    const err = await errorOf(kit.applicant.submit(fresh));
    expect(err.code).toBe('APPLICATION_INCOMPLETE');
    expect((err.details as { missing: string[] }).missing).toEqual(['email']);
  });

  it('gender is mandatory: a complete application without it cannot be submitted', async () => {
    const kit = createHiringKit();
    const { record } = await kit.draft();
    const filled = await kit.fill(record);
    await kit.mem.hiring.update(filled.id, { gender: null }, ['draft']);
    const fresh = (await kit.mem.hiring.findById(filled.id))!;
    expect((await kit.applicant.get(fresh)).checklist.missing).toEqual(['gender']);
    const err = await errorOf(kit.applicant.submit(fresh));
    expect(err.code).toBe('APPLICATION_INCOMPLETE');
    expect((err.details as { missing: string[] }).missing).toEqual(['gender']);
  });

  it('aadhaar and pan stay missing until BOTH the number and the document are on file', async () => {
    const kit = createHiringKit();
    const { record } = await kit.draft();
    await kit.applicant.patch(
      record,
      { panNumber: 'ABCDE1234F', aadhaarNumber: '234567890123' },
      IP,
    );
    const numbersOnly = await kit.applicant.get((await kit.mem.hiring.findById(record.id))!);
    expect(numbersOnly.checklist.missing).toEqual(expect.arrayContaining(['aadhaar', 'pan']));
    const fresh = (await kit.mem.hiring.findById(record.id))!;
    await kit.applicant.saveDocument(fresh, 'aadhaar', JPEG, 'image/jpeg');
    const docOnly = await kit.applicant.get(fresh);
    expect(docOnly.checklist.missing).not.toContain('aadhaar');
    expect(docOnly.checklist.missing).toContain('pan');
  });

  it('a second open application with the same PAN or Aadhaar is 409 DUPLICATE_APPLICATION', async () => {
    const kit = createHiringKit();
    const id = nextIdentity();
    await kit.submitted({ pan: id.pan, aadhaar: id.aadhaar });
    const other = await kit.draft();
    expect(await codeOf(kit.applicant.patch(other.record, { panNumber: id.pan }, IP))).toBe(
      'DUPLICATE_APPLICATION',
    );
    expect(await codeOf(kit.applicant.patch(other.record, { aadhaarNumber: id.aadhaar }, IP))).toBe(
      'DUPLICATE_APPLICATION',
    );
    // The same applicant can re-save their own value.
    const first = kit.mem.store.applications[0]!;
    await expect(
      kit.applicant.patch((await kit.mem.hiring.findById(first.id))!, { panNumber: id.pan }, IP),
    ).rejects.toBeDefined(); // submitted: locked, not duplicate
  });

  it('two drafts may hold the same identity, the first to submit wins', async () => {
    const kit = createHiringKit();
    const id = nextIdentity();
    const a = await kit.draft();
    const b = await kit.draft();
    const fa = await kit.fill(a.record, id);
    const fb = await kit.fill(b.record, id);
    await kit.applicant.submit(fa);
    expect(await codeOf(kit.applicant.submit(fb))).toBe('DUPLICATE_APPLICATION');
  });

  it('a rejected application releases its identity', async () => {
    const kit = createHiringKit();
    const admin = kit.adminUser();
    const id = nextIdentity();
    const first = await kit.submitted({ pan: id.pan, aadhaar: id.aadhaar });
    await kit.workflow.adminTransition(
      admin,
      first.record.id,
      { action: 'reject', note: 'no' },
      kit.meta,
    );
    const again = await kit.draft();
    await expect(
      kit.applicant.patch(again.record, { panNumber: id.pan }, IP),
    ).resolves.toBeDefined();
  });

  it('is locked once submitted, editable again in changes_requested', async () => {
    const kit = createHiringKit();
    const admin = kit.adminUser();
    const s = await kit.submitted();
    expect(await codeOf(kit.applicant.patch(s.record, { bio: 'hello' }, IP))).toBe(
      'APPLICATION_LOCKED',
    );
    expect(await codeOf(kit.applicant.saveDocument(s.record, 'other', JPEG, 'image/jpeg'))).toBe(
      'APPLICATION_LOCKED',
    );
    await kit.workflow.adminTransition(
      admin,
      s.record.id,
      { action: 'request_changes', note: 'photo is blurry' },
      kit.meta,
    );
    const reopened = (await kit.mem.hiring.findById(s.record.id))!;
    expect(reopened.status).toBe('changes_requested');
    expect(reopened.reviewNote).toBe('photo is blurry');
    await expect(kit.applicant.patch(reopened, { bio: 'ok now' }, IP)).resolves.toBeDefined();
    await kit.applicant.saveDocument(reopened, 'photo', PNG, 'image/png');
    const resubmitted = await kit.applicant.submit(reopened);
    expect(resubmitted.status).toBe('submitted');
    expect(resubmitted.reviewNote).toBeNull();
  });
});

describe('HiringApplicantService: documents', () => {
  it('stores the file under applications/<id>/<kind>-<uuid>.<ext> and replaces single kinds', async () => {
    const kit = createHiringKit();
    const { record } = await kit.draft();
    const first = await kit.applicant.saveDocument(record, 'photo', JPEG, 'image/jpeg');
    const path = [...kit.storage.objects.keys()][0]!;
    expect(path).toMatch(new RegExp(`^applications/${record.id}/photo-[0-9a-f-]{36}\\.jpg$`));
    const second = await kit.applicant.saveDocument(record, 'photo', PNG, 'image/png');
    expect(second.id).not.toBe(first.id);
    expect(kit.storage.objects.size).toBe(1); // the old object was removed
    expect(kit.mem.store.documents.filter((d) => d.kind === 'photo')).toHaveLength(1);
  });

  it('checks the real bytes against the declared type and the size', async () => {
    const kit = createHiringKit();
    const { record } = await kit.draft();
    const exe = Buffer.from('MZ\x90\x00 not an image');
    expect(await codeOf(kit.applicant.saveDocument(record, 'photo', exe, 'image/jpeg'))).toBe(
      'UNSUPPORTED_FILE_TYPE',
    );
    expect(await codeOf(kit.applicant.saveDocument(record, 'photo', PNG, 'image/jpeg'))).toBe(
      'UNSUPPORTED_FILE_TYPE',
    );
    expect(
      await codeOf(kit.applicant.saveDocument(record, 'photo', Buffer.alloc(0), 'image/jpeg')),
    ).toBe('UNSUPPORTED_FILE_TYPE');
    const huge = Buffer.concat([JPEG, Buffer.alloc(MAX_DOCUMENT_BYTES)]);
    expect(await codeOf(kit.applicant.saveDocument(record, 'photo', huge, 'image/jpeg'))).toBe(
      'UNSUPPORTED_FILE_TYPE',
    );
    expect(kit.storage.objects.size).toBe(0);
  });

  it('caps multi-document kinds at 5, supports replace, and deletes', async () => {
    const kit = createHiringKit();
    const { record } = await kit.draft();
    const docs = [];
    for (let i = 0; i < 5; i++) {
      docs.push(await kit.applicant.saveDocument(record, 'education', PDF, 'application/pdf'));
    }
    expect(
      await codeOf(kit.applicant.saveDocument(record, 'education', PDF, 'application/pdf')),
    ).toBe('DOCUMENT_LIMIT');
    expect(kit.storage.objects.size).toBe(5); // the rejected upload was cleaned up
    const replaced = await kit.applicant.saveDocument(
      record,
      'education',
      PNG,
      'image/png',
      docs[0]!.id,
    );
    expect(replaced.mimeType).toBe('image/png');
    await kit.applicant.removeDocument(record, replaced.id);
    expect(kit.storage.objects.size).toBe(4);
    expect(await codeOf(kit.applicant.removeDocument(record, replaced.id))).toBe(
      'DOCUMENT_NOT_FOUND',
    );
  });

  it("cannot touch another application's documents", async () => {
    const kit = createHiringKit();
    const a = await kit.draft();
    const b = await kit.draft();
    const doc = await kit.applicant.saveDocument(a.record, 'other', JPEG, 'image/jpeg');
    expect(await codeOf(kit.applicant.removeDocument(b.record, doc.id))).toBe('DOCUMENT_NOT_FOUND');
  });

  it('cleans the stored object up when the database refuses the document', async () => {
    const kit = createHiringKit();
    const { record } = await kit.draft();
    kit.mem.hiring.saveDocument = () => Promise.reject(new Error('db down'));
    await expect(kit.applicant.saveDocument(record, 'photo', JPEG, 'image/jpeg')).rejects.toThrow(
      'db down',
    );
    expect(kit.storage.objects.size).toBe(0);
  });
});

describe('HiringApplicantService: travel preferences', () => {
  async function setup() {
    const kit = createHiringKit();
    const { record } = await kit.draft();
    const travel = async (body: Parameters<typeof kit.applicant.patch>[1]) => {
      const fresh = (await kit.mem.hiring.findById(record.id))!;
      return kit.applicant.patch(fresh, body, IP);
    };
    return { kit, travel };
  }

  it('is missing until both questions are answered', async () => {
    const { travel } = await setup();
    expect((await travel({ bio: 'x' })).checklist.missing).toContain('travel');
    expect((await travel({ travelOutsideCity: false })).checklist.missing).toContain('travel');
    expect((await travel({ travelOutsideIndia: false })).checklist.missing).not.toContain('travel');
  });

  it('outside city = yes needs a radius', async () => {
    const { travel } = await setup();
    await travel({ travelOutsideIndia: false });
    const noRadius = await travel({ travelOutsideCity: true });
    expect(noRadius.travelRadiusKm).toBeNull();
    expect(noRadius.checklist.missing).toContain('travel');
    const withRadius = await travel({ travelRadiusKm: 250 });
    expect(withRadius).toMatchObject({ travelOutsideCity: true, travelRadiusKm: 250 });
    expect(withRadius.checklist.missing).not.toContain('travel');
  });

  it('outside city = no clears the radius, also when one is sent along with it', async () => {
    const { travel } = await setup();
    await travel({ travelOutsideIndia: true, travelOutsideCity: true, travelRadiusKm: 400 });
    const cleared = await travel({ travelOutsideCity: false });
    expect(cleared).toMatchObject({ travelOutsideCity: false, travelRadiusKm: null });
    expect(cleared.checklist.missing).not.toContain('travel');

    const ignored = await travel({ travelOutsideCity: false, travelRadiusKm: 100 });
    expect(ignored.travelRadiusKm).toBeNull();
  });

  it('a radius sent while outside city is not yes is ignored, never an error', async () => {
    const { travel } = await setup();
    // unanswered
    expect((await travel({ travelRadiusKm: 50 })).travelRadiusKm).toBeNull();
    // answered no
    await travel({ travelOutsideCity: false });
    expect((await travel({ travelRadiusKm: 50 })).travelRadiusKm).toBeNull();
  });

  it('going outside India is independent of travelling outside the city', async () => {
    const { travel } = await setup();
    const a = await travel({ travelOutsideCity: false, travelOutsideIndia: true });
    expect(a).toMatchObject({ travelOutsideCity: false, travelOutsideIndia: true });
    expect(a.checklist.missing).not.toContain('travel');
    const b = await travel({
      travelOutsideCity: true,
      travelRadiusKm: 80,
      travelOutsideIndia: false,
    });
    expect(b).toMatchObject({
      travelOutsideCity: true,
      travelOutsideIndia: false,
      travelRadiusKm: 80,
    });
  });

  it('keeps the radius when only the answer to the India question changes', async () => {
    const { travel } = await setup();
    await travel({ travelOutsideCity: true, travelOutsideIndia: false, travelRadiusKm: 300 });
    const v = await travel({ travelOutsideIndia: true });
    expect(v).toMatchObject({
      travelOutsideCity: true,
      travelOutsideIndia: true,
      travelRadiusKm: 300,
    });
  });
});

describe('HiringApplicantService: submit and status', () => {
  it('submit without everything is 409 APPLICATION_INCOMPLETE with the missing keys', async () => {
    const kit = createHiringKit();
    const { record } = await kit.draft();
    const err = await errorOf(kit.applicant.submit(record));
    expect(err.code).toBe('APPLICATION_INCOMPLETE');
    expect((err.details as { missing: string[] }).missing).toContain('consent');
  });

  it('a complete application submits, stamps submittedAt, and writes an applicant event', async () => {
    const kit = createHiringKit();
    const s = await kit.submitted();
    expect(s.record.status).toBe('submitted');
    expect(s.record.submittedAt).not.toBeNull();
    const events = await kit.mem.hiring.listEvents(s.record.id);
    expect(events[0]).toMatchObject({
      action: 'submit',
      fromStatus: 'draft',
      toStatus: 'submitted',
      actorUserId: null,
    });
    expect(await codeOf(kit.applicant.submit(s.record))).toBe('INVALID_TRANSITION');
  });

  it('public status needs the right reference AND token; every mismatch is the same 404', async () => {
    const kit = createHiringKit();
    const a = await kit.draft();
    const b = await kit.draft();
    expect(await kit.applicant.publicStatus(a.referenceCode.toLowerCase(), a.token)).toMatchObject({
      status: 'draft',
      interview: null,
    });
    for (const [ref, token] of [
      [a.referenceCode, b.token],
      [b.referenceCode, a.token],
      [a.referenceCode, undefined],
      [a.referenceCode, 'x'.repeat(43)],
      ['not-a-code', a.token],
      ['TP-ZZZZZZ', a.token],
    ] as const) {
      expect(await codeOf(kit.applicant.publicStatus(ref, token))).toBe('APPLICATION_NOT_FOUND');
    }
  });

  it('exposes the interview link only after the admin scheduled it', async () => {
    const kit = createHiringKit();
    const admin = kit.adminUser();
    const s = await kit.submitted();
    await kit.workflow.adminTransition(
      admin,
      s.record.id,
      {
        action: 'schedule_interview',
        scheduledAt: new Date(Date.now() + 86_400_000).toISOString(),
        meetUrl: 'https://meet.google.com/xyz',
      },
      kit.meta,
    );
    const status = await kit.applicant.publicStatus(s.referenceCode, s.token);
    expect(status.status).toBe('interview_scheduled');
    expect(status.interview?.meetUrl).toBe('https://meet.google.com/xyz');
  });
});

describe('header name', () => {
  it('is lower-case so Node exposes it', () => {
    expect(HIRING_TOKEN_HEADER).toBe(HIRING_TOKEN_HEADER.toLowerCase());
  });
});
