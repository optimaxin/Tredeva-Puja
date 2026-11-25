import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { ENV } from '../src/config/config.module.js';
import { validateEnv } from '../src/config/env.js';
import { FakeTokenVerifier } from '../src/modules/auth/testing/fake-token-verifier.js';
import { CLAIMS_WRITER, TOKEN_VERIFIER } from '../src/modules/auth/token-verifier.js';
import { CAPTCHA_VERIFIER } from '../src/modules/hiring/captcha.js';
import {
  FIREBASE_ACCOUNT_ADMIN,
  NotConfiguredAccountAdmin,
  type FirebaseAccountAdmin,
} from '../src/modules/hiring/firebase/firebase-account-admin.js';
import { HIRING_REPOSITORY } from '../src/modules/hiring/repositories/hiring.repository.js';
import { FakeFirebaseAccountAdmin } from '../src/modules/hiring/testing/fake-firebase-account-admin.js';
import { createInMemoryHiring } from '../src/modules/hiring/testing/in-memory.js';
import { InMemoryFileStorage } from '../src/modules/pandits/storage/in-memory-file-storage.js';
import { PRIVATE_FILE_STORAGE } from '../src/modules/pandits/storage/private-file-storage.js';
import { PANDITS_REPOSITORY } from '../src/modules/pandits/repositories/pandits.repository.js';
import { TRAINING_REPOSITORY } from '../src/modules/pandits/repositories/training.repository.js';
import { createInMemoryPandits } from '../src/modules/pandits/testing/in-memory.js';
import { JPEG, PDF, PNG } from '../src/modules/pandits/testing/kit.js';
import { ADDRESSES_REPOSITORY } from '../src/modules/users/repositories/addresses.repository.js';
import { AUDIT_REPOSITORY } from '../src/modules/users/repositories/audit.repository.js';
import { FAMILY_MEMBERS_REPOSITORY } from '../src/modules/users/repositories/family-members.repository.js';
import { USERS_REPOSITORY } from '../src/modules/users/repositories/users.repository.js';
import { createInMemoryIdentity } from '../src/modules/users/testing/in-memory.js';
import type { CaptchaVerifier } from '../src/modules/hiring/captcha.js';

// Production wiring (configureApp, global guards, filters, raw upload parsers, throttler) with a fake
// Firebase verifier, a fake Firebase account admin, an in-memory bucket and in-memory repositories.

const API = '/api/v1';
const MEET = 'https://meet.google.com/abc-defg-hij';
const LOGIN_EMAIL = 'ramesh.pandit@example.com';
const PASSWORD = 'Sunrise-2026-pandit';

interface Harness {
  app: INestApplication;
  server: ReturnType<INestApplication['getHttpServer']>;
  verifier: FakeTokenVerifier;
  identity: ReturnType<typeof createInMemoryIdentity>;
  pandits: ReturnType<typeof createInMemoryPandits>;
  hiring: ReturnType<typeof createInMemoryHiring>;
  storage: InMemoryFileStorage;
  firebase: FakeFirebaseAccountAdmin;
}

async function boot(
  captcha?: CaptchaVerifier,
  accountAdmin?: FirebaseAccountAdmin,
): Promise<Harness> {
  const env = validateEnv({
    APP_ENV: 'dev',
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    RATE_LIMIT_MAX: '100000',
    APP_DOMAIN: 'staging.example.com',
  });
  const verifier = new FakeTokenVerifier();
  const identity = createInMemoryIdentity();
  const pandits = createInMemoryPandits(identity.store);
  const hiring = createInMemoryHiring(identity.store, pandits.store);
  const storage = new InMemoryFileStorage();
  const firebase = new FakeFirebaseAccountAdmin();
  let builder = Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(ENV)
    .useValue(env)
    .overrideProvider(TOKEN_VERIFIER)
    .useValue(verifier)
    .overrideProvider(CLAIMS_WRITER)
    .useValue(verifier)
    .overrideProvider(USERS_REPOSITORY)
    .useValue(identity.users)
    .overrideProvider(ADDRESSES_REPOSITORY)
    .useValue(identity.addresses)
    .overrideProvider(FAMILY_MEMBERS_REPOSITORY)
    .useValue(identity.familyMembers)
    .overrideProvider(AUDIT_REPOSITORY)
    .useValue(identity.audit)
    .overrideProvider(PANDITS_REPOSITORY)
    .useValue(pandits.pandits)
    .overrideProvider(TRAINING_REPOSITORY)
    .useValue(pandits.training)
    .overrideProvider(HIRING_REPOSITORY)
    .useValue(hiring.hiring)
    .overrideProvider(PRIVATE_FILE_STORAGE)
    .useValue(storage)
    .overrideProvider(FIREBASE_ACCOUNT_ADMIN)
    .useValue(accountAdmin ?? firebase);
  if (captcha) builder = builder.overrideProvider(CAPTCHA_VERIFIER).useValue(captcha);
  const moduleRef = await builder.compile();
  const app = moduleRef.createNestApplication({ bufferLogs: true });
  await configureApp(app, env);
  return {
    app,
    server: app.getHttpServer(),
    verifier,
    identity,
    pandits,
    hiring,
    storage,
    firebase,
  };
}

let ip = 0;
const freshIp = () => `10.7.${Math.floor(ip / 250)}.${(ip++ % 250) + 1}`;
const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });
const day = () => new Date(Date.now() + 2 * 86_400_000).toISOString();
let identitySeq = 0;
const nextIdentity = () => {
  identitySeq += 1;
  return {
    aadhaar: `4567${String(identitySeq).padStart(8, '0')}`,
    pan: `PUBLC${String(identitySeq).padStart(4, '0')}Q`,
  };
};

describe('Public pandit hiring (e2e)', () => {
  let h: Harness;
  let seq = 0;

  beforeAll(async () => {
    h = await boot();
  });
  afterAll(() => h.app.close());

  // ---- public client: ONLY X-Hiring-Token, no Authorization, no Firebase session
  const pub = (
    method: 'get' | 'post' | 'patch' | 'put' | 'delete',
    path: string,
    token?: string,
    fixedIp?: string,
  ) => {
    const req = request(h.server)
      [method](`${API}${path}`)
      .set('X-Forwarded-For', fixedIp ?? freshIp());
    return token ? req.set('X-Hiring-Token', token) : req;
  };

  async function newDraft() {
    const res = await pub('post', '/hiring/applications').send({}).expect(201);
    return res.body as { id: string; referenceCode: string; accessToken: string };
  }

  const upload = (token: string, kind: string, bytes: Buffer, type: string) =>
    pub('put', `/hiring/applications/me/documents/${kind}`, token)
      .set('Content-Type', type)
      .send(bytes);

  async function fillAndSubmit(overrides: { aadhaar?: string; pan?: string } = {}) {
    const d = await newDraft();
    const id = nextIdentity();
    await pub('patch', '/hiring/applications/me', d.accessToken)
      .send({
        fullName: 'Pt. Ramesh Sharma',
        phone: '98765 43210',
        email: 'Ramesh.Sharma@Example.com',
        city: 'Varanasi',
        state: 'Uttar Pradesh',
        dateOfBirth: '1985-04-12',
        gender: 'male',
        education: [
          { degree: 'Shastri', institution: 'Sampurnanand Sanskrit University', year: 2005 },
        ],
        experienceYears: 12,
        specializations: ['satyanarayan-katha', 'griha-pravesh'],
        languages: ['hi', 'sa'],
        travelOutsideCity: true,
        travelOutsideIndia: false,
        travelRadiusKm: 250,
        weeklyAvailability: [
          { weekday: 1, start: '06:00', end: '12:00' },
          { weekday: 6, start: '06:00', end: '18:00' },
        ],
        aadhaarNumber: overrides.aadhaar ?? id.aadhaar,
        panNumber: overrides.pan ?? id.pan,
        consent: true,
      })
      .expect(200);
    await upload(d.accessToken, 'photo', JPEG, 'image/jpeg').expect(201);
    await upload(d.accessToken, 'aadhaar', PNG, 'image/png').expect(201);
    await upload(d.accessToken, 'pan', PDF, 'application/pdf').expect(201);
    const submitted = await pub('post', '/hiring/applications/me/submit', d.accessToken).expect(
      200,
    );
    return { ...d, application: submitted.body as Record<string, unknown> };
  }

  // ---- admin side
  function adminUser(roles: ('admin' | 'super_admin')[] = ['admin']) {
    const uid = `admin-${++seq}`;
    const u = h.identity.users.seedUser(uid, ['customer', ...roles]);
    h.verifier.issue(`tok-${uid}`, { uid });
    return { token: `tok-${uid}`, id: u.id };
  }
  function staffUser(permissions: string[]) {
    const uid = `staff-${++seq}`;
    const u = h.identity.users.seedUser(uid, ['customer']);
    h.identity.users.seedStaff(u.id, permissions as never);
    h.verifier.issue(`tok-${uid}`, { uid });
    return { token: `tok-${uid}`, id: u.id };
  }
  const as = (method: 'get' | 'post' | 'patch' | 'put' | 'delete', path: string, token: string) =>
    request(h.server)[method](`${API}${path}`).set(bearer(token)).set('X-Forwarded-For', freshIp());

  describe('the public form', () => {
    it('needs no login: a draft is created and the access token is shown once', async () => {
      const res = await pub('post', '/hiring/applications').send({}).expect(201);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.body.referenceCode).toMatch(/^TP-[A-HJ-NP-Z2-9]{6}$/);
      expect(res.body.accessToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
      // only the hash is stored
      expect(JSON.stringify(h.hiring.store.applications)).not.toContain(res.body.accessToken);
    });

    it('the token authenticates through X-Hiring-Token or a Bearer header, nothing else', async () => {
      const d = await newDraft();
      const viaHeader = await pub('get', '/hiring/applications/me', d.accessToken).expect(200);
      expect(viaHeader.body).toMatchObject({
        id: d.id,
        status: 'draft',
        referenceCode: d.referenceCode,
      });
      expect(viaHeader.body.checklist.complete).toBe(false);
      await request(h.server)
        .get(`${API}/hiring/applications/me`)
        .set(bearer(d.accessToken))
        .set('X-Forwarded-For', freshIp())
        .expect(200);
      // not from the URL
      const viaUrl = await pub('get', `/hiring/applications/me?token=${d.accessToken}`);
      expect(viaUrl.status).toBe(401);
    });

    it('missing, malformed, unknown and cross-application tokens are all the same 401', async () => {
      const a = await newDraft();
      for (const token of [
        undefined,
        'short',
        'A'.repeat(43),
        `${a.accessToken.slice(0, -1)}${a.accessToken.endsWith('A') ? 'B' : 'A'}`,
      ]) {
        for (const [method, path] of [
          ['get', '/hiring/applications/me'],
          ['patch', '/hiring/applications/me'],
          ['post', '/hiring/applications/me/submit'],
          ['delete', '/hiring/applications/me/documents/00000000-0000-4000-8000-000000000000'],
        ] as const) {
          const res = await pub(method, path, token).send({});
          expect(res.status, `${method} ${path} ${token ?? '(none)'}`).toBe(401);
          expect(res.body.error.code).toBe('UNAUTHENTICATED');
        }
      }
    });

    it('a Firebase ID token is not an application token', async () => {
      h.verifier.issue('tok-firebase-user', { uid: 'someone' });
      const res = await request(h.server)
        .get(`${API}/hiring/applications/me`)
        .set(bearer('tok-firebase-user'))
        .set('X-Forwarded-For', freshIp());
      expect(res.status).toBe(401);
    });

    it('PATCH is strict (400 VALIDATION_ERROR) and never echoes the PAN or Aadhaar number', async () => {
      const d = await newDraft();
      for (const body of [
        {},
        { status: 'passed' },
        { panNumber: 'bad' },
        { aadhaarNumber: '12' },
        { state: 'Atlantis' },
        { phone: '123' },
        { consent: false },
        { userId: 'x' },
      ]) {
        const res = await pub('patch', '/hiring/applications/me', d.accessToken).send(body);
        expect(res.status, JSON.stringify(body)).toBe(400);
        expect(res.body.error.code).toBe('VALIDATION_ERROR');
      }
      const ok = await pub('patch', '/hiring/applications/me', d.accessToken)
        .send({
          panNumber: 'abcde1234f',
          aadhaarNumber: '2345 6789 0123',
          phone: '9876543210',
          consent: true,
        })
        .expect(200);
      expect(ok.body).toMatchObject({
        panLast4: '234F',
        aadhaarProvided: true,
        phone: '+919876543210',
      });
      expect(ok.body.consentAcceptedAt).toEqual(expect.any(String));
      const text = JSON.stringify(ok.body);
      expect(text).not.toContain('ABCDE1234F');
      expect(text).not.toContain('234567890123');
      expect(JSON.stringify(h.hiring.store.applications)).not.toContain('234567890123');
    });

    it('documents: raw upload with the token only; wrong type, oversize and no token are refused', async () => {
      const d = await newDraft();
      const ok = await upload(d.accessToken, 'photo', JPEG, 'image/jpeg').expect(201);
      expect(ok.body).toMatchObject({ kind: 'photo', mimeType: 'image/jpeg', review: 'uploaded' });
      expect(JSON.stringify(ok.body)).not.toContain('applications/');
      const path = [...h.storage.objects.keys()].find((k) =>
        k.startsWith(`applications/${d.id}/photo-`),
      );
      expect(path).toBeDefined();

      const lie = await upload(
        d.accessToken,
        'photo',
        Buffer.from('MZ not an image'),
        'image/jpeg',
      );
      expect(lie.status).toBe(400);
      expect(lie.body.error.code).toBe('UNSUPPORTED_FILE_TYPE');
      const huge = await upload(
        d.accessToken,
        'other',
        Buffer.concat([JPEG, Buffer.alloc(5 * 1024 * 1024)]),
        'image/jpeg',
      );
      expect(huge.status).toBe(413);
      expect(huge.body.error.code).toBe('FILE_TOO_LARGE');
      expect((await upload(d.accessToken, 'nonsense', JPEG, 'image/jpeg')).status).toBe(400);

      const anon = await pub('put', '/hiring/applications/me/documents/photo')
        .set('Content-Type', 'image/jpeg')
        .send(JPEG);
      expect(anon.status).toBe(401);
      const bad = await upload('A'.repeat(43), 'photo', JPEG, 'image/jpeg');
      expect(bad.status).toBe(401);

      await pub('delete', `/hiring/applications/me/documents/${ok.body.id}`, d.accessToken).expect(
        204,
      );
      expect(
        [...h.storage.objects.keys()].some((k) => k.startsWith(`applications/${d.id}/photo-`)),
      ).toBe(false);
    });

    it("one applicant cannot read, delete or replace another applicant's document", async () => {
      const a = await newDraft();
      const b = await newDraft();
      const doc = (await upload(a.accessToken, 'other', JPEG, 'image/jpeg').expect(201)).body;
      expect(
        (await pub('delete', `/hiring/applications/me/documents/${doc.id}`, b.accessToken)).status,
      ).toBe(404);
      const mine = await pub('get', '/hiring/applications/me', b.accessToken).expect(200);
      expect(mine.body.documents).toEqual([]);
    });

    it('submit: 409 APPLICATION_INCOMPLETE lists the missing keys; complete applications submit and then lock', async () => {
      const d = await newDraft();
      const res = await pub('post', '/hiring/applications/me/submit', d.accessToken);
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('APPLICATION_INCOMPLETE');
      // exactly these keys, in this order (the frontend maps them to copy)
      expect(res.body.error.details.missing).toEqual([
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

      const s = await fillAndSubmit();
      expect(s.application).toMatchObject({
        status: 'submitted',
        checklist: { complete: true, missing: [] },
      });
      expect(s.application.submittedAt).toEqual(expect.any(String));
      const locked = await pub('patch', '/hiring/applications/me', s.accessToken).send({
        bio: 'x',
      });
      expect(locked.status).toBe(409);
      expect(locked.body.error.code).toBe('APPLICATION_LOCKED');
      expect((await upload(s.accessToken, 'other', JPEG, 'image/jpeg')).status).toBe(409);
      expect((await pub('post', '/hiring/applications/me/submit', s.accessToken)).status).toBe(409);
    });

    it('gender is mandatory: everything else filled in, no gender -> 409 naming only gender', async () => {
      const d = await newDraft();
      const id = nextIdentity();
      await pub('patch', '/hiring/applications/me', d.accessToken)
        .send({
          fullName: 'Pt. Ramesh Sharma',
          phone: '98765 43210',
          email: 'ramesh@example.com',
          city: 'Varanasi',
          state: 'Uttar Pradesh',
          dateOfBirth: '1985-04-12',
          education: [{ degree: 'Shastri', institution: 'SSU', year: 2005 }],
          experienceYears: 12,
          specializations: ['satyanarayan-katha'],
          languages: ['hi'],
          travelOutsideCity: false,
          travelOutsideIndia: true,
          weeklyAvailability: [{ weekday: 1, start: '06:00', end: '12:00' }],
          aadhaarNumber: id.aadhaar,
          panNumber: id.pan,
          consent: true,
        })
        .expect(200);
      await upload(d.accessToken, 'photo', JPEG, 'image/jpeg').expect(201);
      await upload(d.accessToken, 'aadhaar', PNG, 'image/png').expect(201);
      await upload(d.accessToken, 'pan', PDF, 'application/pdf').expect(201);
      const res = await pub('post', '/hiring/applications/me/submit', d.accessToken);
      expect(res.status).toBe(409);
      expect(res.body.error.details.missing).toEqual(['gender']);
      // a null gender can never be sent to clear it
      expect(
        (await pub('patch', '/hiring/applications/me', d.accessToken).send({ gender: null }))
          .status,
      ).toBe(400);
      await pub('patch', '/hiring/applications/me', d.accessToken)
        .send({ gender: 'female' })
        .expect(200);
      await pub('post', '/hiring/applications/me/submit', d.accessToken).expect(200);
    });

    it('the map is gone: serviceLocation / serviceRadiusKm / serviceAddressText are 400', async () => {
      const d = await newDraft();
      for (const body of [
        { serviceLocation: { latitude: 25.3, longitude: 82.9 }, serviceRadiusKm: 15 },
        { serviceRadiusKm: 15 },
        { serviceAddressText: 'Varanasi' },
      ]) {
        const res = await pub('patch', '/hiring/applications/me', d.accessToken).send(body);
        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe('VALIDATION_ERROR');
      }
    });

    it('travel: a radius needs outside-city = yes; no clears it; India is independent', async () => {
      const d = await newDraft();
      const patch = (body: Record<string, unknown>) =>
        pub('patch', '/hiring/applications/me', d.accessToken).send(body);
      expect((await patch({ travelRadiusKm: 0 })).status).toBe(400);
      expect((await patch({ travelRadiusKm: 3001 })).status).toBe(400);
      expect((await patch({ travelOutsideCity: 'yes' })).status).toBe(400);

      let res = await patch({ travelOutsideCity: true, travelOutsideIndia: false }).expect(200);
      expect(res.body).toMatchObject({ travelOutsideCity: true, travelRadiusKm: null });
      expect(res.body.checklist.missing).toContain('travel');
      res = await patch({ travelRadiusKm: 300 }).expect(200);
      expect(res.body.checklist.missing).not.toContain('travel');
      res = await patch({ travelOutsideCity: false, travelRadiusKm: 300 }).expect(200);
      expect(res.body).toMatchObject({ travelOutsideCity: false, travelRadiusKm: null });
      res = await patch({ travelOutsideIndia: true }).expect(200);
      expect(res.body).toMatchObject({
        travelOutsideCity: false,
        travelOutsideIndia: true,
        travelRadiusKm: null,
      });
      expect(res.body.checklist.missing).not.toContain('travel');
    });

    it('a duplicate PAN or Aadhaar on an open application is 409 DUPLICATE_APPLICATION, without saying whose', async () => {
      const id = nextIdentity();
      await fillAndSubmit(id);
      const other = await newDraft();
      for (const body of [{ panNumber: id.pan }, { aadhaarNumber: id.aadhaar }]) {
        const res = await pub('patch', '/hiring/applications/me', other.accessToken).send(body);
        expect(res.status).toBe(409);
        expect(res.body.error.code).toBe('DUPLICATE_APPLICATION');
        expect(JSON.stringify(res.body)).not.toMatch(/TP-|Ramesh/);
      }
    });

    it('a filled honeypot looks like a success and stores nothing', async () => {
      const before = h.hiring.store.applications.length;
      const res = await pub('post', '/hiring/applications')
        .send({ website: 'http://spam.example' })
        .expect(201);
      expect(res.body.accessToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(h.hiring.store.applications.length).toBe(before);
      expect((await pub('get', '/hiring/applications/me', res.body.accessToken)).status).toBe(401);
    });

    it('creating drafts is limited to 5 per hour per IP (429), other IPs are unaffected', async () => {
      const mine = '198.51.100.77';
      for (let i = 0; i < 5; i++)
        await pub('post', '/hiring/applications', undefined, mine).send({}).expect(201);
      const sixth = await pub('post', '/hiring/applications', undefined, mine).send({});
      expect(sixth.status).toBe(429);
      await pub('post', '/hiring/applications', undefined, '198.51.100.78').send({}).expect(201);
    });

    it('unknown keys on the draft body are rejected', async () => {
      expect((await pub('post', '/hiring/applications').send({ status: 'passed' })).status).toBe(
        400,
      );
    });
  });

  describe('the status check', () => {
    it('needs reference + token (header or query); every mismatch is the same 404', async () => {
      const d = await newDraft();
      const viaHeader = await pub(
        'get',
        `/hiring/status?reference=${d.referenceCode}`,
        d.accessToken,
      ).expect(200);
      expect(viaHeader.body).toEqual({ status: 'draft', reviewNote: null, interview: null });
      expect(
        (
          await pub(
            'get',
            `/hiring/status?reference=${d.referenceCode.toLowerCase()}&token=${d.accessToken}`,
          ).expect(200)
        ).body.status,
      ).toBe('draft');
      const other = await newDraft();
      for (const path of [
        `/hiring/status?reference=${d.referenceCode}&token=${other.accessToken}`,
        `/hiring/status?reference=${other.referenceCode}&token=${d.accessToken}`,
        `/hiring/status?reference=${d.referenceCode}`,
        `/hiring/status?reference=TP-ZZZZZZ&token=${d.accessToken}`,
        `/hiring/status?reference=nonsense&token=${d.accessToken}`,
      ]) {
        const res = await pub('get', path);
        expect(res.status, path).toBe(404);
        expect(res.body.error.code).toBe('APPLICATION_NOT_FOUND');
      }
      expect((await pub('get', '/hiring/status')).status).toBe(400);
    });

    it('shows the review note after changes are requested, and lets the applicant fix and resubmit', async () => {
      const s = await fillAndSubmit();
      const root = adminUser();
      await as('post', `/admin/hiring/${s.id}/transitions`, root.token)
        .send({ action: 'request_changes', note: 'The PAN photo is blurry' })
        .expect(200);
      const status = await pub(
        'get',
        `/hiring/status?reference=${s.referenceCode}`,
        s.accessToken,
      ).expect(200);
      expect(status.body).toEqual({
        status: 'changes_requested',
        reviewNote: 'The PAN photo is blurry',
        interview: null,
      });
      await upload(s.accessToken, 'pan', PDF, 'application/pdf').expect(201);
      const again = await pub('post', '/hiring/applications/me/submit', s.accessToken).expect(200);
      expect(again.body).toMatchObject({ status: 'submitted', reviewNote: null });
    });
  });

  describe('admin access', () => {
    it('the hiring admin routes need a real session and the right feature (403 FORBIDDEN names it)', async () => {
      const s = await fillAndSubmit();
      expect((await pub('get', '/admin/hiring')).status).toBe(401);
      expect((await pub('get', '/admin/hiring', s.accessToken)).status).toBe(401); // an applicant token is not a session
      const nobody = staffUser(['pandits.view']);
      const res = await as('get', '/admin/hiring', nobody.token);
      expect(res.status).toBe(403);
      expect(res.body.error.details.required).toEqual(['hiring.view']);

      const viewer = staffUser(['hiring.view']);
      expect((await as('get', '/admin/hiring', viewer.token)).status).toBe(200);
      const noDocs = await as(
        'get',
        `/admin/hiring/${s.id}/documents/${(s.application.documents as { id: string }[])[0]!.id}/url`,
        viewer.token,
      );
      expect(noDocs.status).toBe(403);
      expect(noDocs.body.error.details.required).toEqual(['hiring.view', 'hiring.documents']);
      expect(
        (
          await as('post', `/admin/hiring/${s.id}/transitions`, viewer.token).send({
            action: 'reject',
            note: 'x',
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await as('post', `/admin/hiring/${s.id}/create-account`, viewer.token).send({
            loginEmail: LOGIN_EMAIL,
          })
        ).status,
      ).toBe(403);
      expect(
        (await as('post', `/admin/hiring/${s.id}/reset-password`, viewer.token).send({})).status,
      ).toBe(403);
    });

    it('lists the queue, counts, finds by reference code, and masks personal data', async () => {
      const root = adminUser();
      const s = await fillAndSubmit();
      const list = (await as('get', '/admin/hiring?status=submitted', root.token).expect(200)).body;
      expect(list.items.map((r: { id: string }) => r.id)).toContain(s.id);
      const byCode = (await as('get', `/admin/hiring?q=${s.referenceCode}`, root.token).expect(200))
        .body;
      expect(byCode.items.map((r: { id: string }) => r.id)).toEqual([s.id]);
      expect(
        (await as('get', '/admin/hiring/counts', root.token).expect(200)).body.counts.submitted,
      ).toBeGreaterThanOrEqual(1);
      const detail = (await as('get', `/admin/hiring/${s.id}`, root.token).expect(200)).body;
      expect(detail).toMatchObject({
        id: s.id,
        status: 'submitted',
        aadhaarDuplicate: false,
        availableActions: ['request_changes', 'schedule_interview', 'reject'],
      });
      expect(detail.phone).toMatch(/\*/);
      expect(detail.email).toMatch(/\*/);
      expect(detail.loginEmailSuggestion).toBe('ramesh.sharma@example.com');
      expect(JSON.stringify({ ...detail, loginEmailSuggestion: undefined })).not.toContain(
        '9876543210',
      );
      // a reviewer without hiring.accounts does not get the real email
      const reviewer = staffUser(['hiring.view', 'hiring.review']);
      const masked = (await as('get', `/admin/hiring/${s.id}`, reviewer.token).expect(200)).body;
      expect(masked.loginEmailSuggestion).toBeNull();
      expect(JSON.stringify(masked)).not.toContain('ramesh.sharma@example.com');
    });

    it('the document viewer mints an audited, 5-minute signed URL; another application is a 404', async () => {
      const root = adminUser();
      const clerk = staffUser(['hiring.view', 'hiring.documents']);
      const a = await fillAndSubmit();
      const b = await fillAndSubmit();
      const docA = (a.application.documents as { id: string }[])[0]!;
      const docB = (b.application.documents as { id: string }[])[0]!;
      const url = (
        await as('get', `/admin/hiring/${a.id}/documents/${docA.id}/url`, clerk.token).expect(200)
      ).body;
      expect(url.url).toMatch(/^https:\/\/storage\.test\//);
      expect(h.storage.signed.at(-1)!.ttlSeconds).toBe(300);
      expect(
        h.identity.store.audit.some(
          (r) => r.action === 'hiring.document.view' && r.actorUserId === clerk.id,
        ),
      ).toBe(true);
      expect(
        (await as('get', `/admin/hiring/${a.id}/documents/${docB.id}/url`, root.token)).status,
      ).toBe(404);
      const rejected = await as('patch', `/admin/hiring/${a.id}/documents/${docA.id}`, clerk.token)
        .send({ review: 'rejected', note: 'blurry' })
        .expect(200);
      expect(rejected.body).toMatchObject({ review: 'rejected', reviewNote: 'blurry' });
    });
  });

  describe('the whole journey: apply -> screen -> create account -> first login -> onboard -> approve', () => {
    it('walks it over HTTP', async () => {
      const root = adminUser();
      const reviewer = staffUser(['hiring.view', 'hiring.documents', 'hiring.review']);
      const clerk = staffUser(['hiring.view', 'hiring.accounts']);
      const mod = h.pandits.training.seedModule({
        slug: 'hiring-journey-basics',
        titleEn: 'Basics',
        quiz: [
          {
            id: 'q1',
            text: { en: 'Pick B' },
            options: [{ en: 'A' }, { en: 'B' }],
            correctIndex: 1,
          },
        ],
      });
      h.pandits.training.seedPolicy({ kind: 'pandit_agreement', titleEn: 'Agreement', version: 1 });

      // 1. anyone applies
      const s = await fillAndSubmit();

      // 2. screening by staff with the right features
      expect(
        (
          await as('post', `/admin/hiring/${s.id}/transitions`, reviewer.token).send({
            action: 'pass',
          })
        ).status,
      ).toBe(409); // no interview yet
      await as('post', `/admin/hiring/${s.id}/transitions`, reviewer.token)
        .send({ action: 'schedule_interview', scheduledAt: day(), meetUrl: MEET })
        .expect(200);
      const status = (
        await pub('get', `/hiring/status?reference=${s.referenceCode}`, s.accessToken).expect(200)
      ).body;
      expect(status).toMatchObject({ status: 'interview_scheduled', interview: { meetUrl: MEET } });
      const passed = (
        await as('post', `/admin/hiring/${s.id}/transitions`, reviewer.token)
          .send({ action: 'pass' })
          .expect(200)
      ).body;
      expect(passed.status).toBe('passed');

      // 3. account creation needs the documents ACCEPTED and hiring.accounts
      const early = await as('post', `/admin/hiring/${s.id}/create-account`, clerk.token).send({
        loginEmail: LOGIN_EMAIL,
        temporaryPassword: PASSWORD,
      });
      expect(early.status).toBe(409);
      expect(early.body.error.code).toBe('DOCUMENTS_NOT_ACCEPTED');
      expect(
        (
          await as('post', `/admin/hiring/${s.id}/create-account`, reviewer.token).send({
            loginEmail: LOGIN_EMAIL,
          })
        ).status,
      ).toBe(403);
      for (const d of passed.documents as { id: string; kind: string }[]) {
        if (['photo', 'aadhaar', 'pan'].includes(d.kind)) {
          await as('patch', `/admin/hiring/${s.id}/documents/${d.id}`, reviewer.token)
            .send({ review: 'accepted' })
            .expect(200);
        }
      }
      const created = await as('post', `/admin/hiring/${s.id}/create-account`, clerk.token).send({
        loginEmail: LOGIN_EMAIL,
        temporaryPassword: PASSWORD,
      });
      expect(created.status).toBe(201);
      expect(created.headers['cache-control']).toBe('no-store');
      expect(created.body).toMatchObject({
        loginEmail: LOGIN_EMAIL,
        temporaryPassword: PASSWORD,
        loginUrl: 'https://staging.example.com/en/sign-in',
      });
      const { userId, panditId } = created.body as { userId: string; panditId: string };
      const uid = h.firebase.accounts.get(LOGIN_EMAIL)!.uid;
      // the password is never stored or audited
      const stores = JSON.stringify({
        audit: h.identity.store.audit,
        users: h.identity.store.users,
        hiring: h.hiring.store,
        pandits: h.pandits.store,
      });
      expect(stores).not.toContain(PASSWORD);
      expect(
        h.identity.store.audit.some(
          (r) => r.action === 'hiring.create_account' && r.actorUserId === clerk.id,
        ),
      ).toBe(true);
      // a second attempt is refused
      expect(
        (
          await as('post', `/admin/hiring/${s.id}/create-account`, clerk.token).send({
            loginEmail: 'other@example.com',
          })
        ).status,
      ).toBe(409);
      const after = (await as('get', `/admin/hiring/${s.id}`, root.token).expect(200)).body;
      expect(after).toMatchObject({ status: 'account_created', userId });
      expect(
        (await pub('get', `/hiring/status?reference=${s.referenceCode}`, s.accessToken).expect(200))
          .body.status,
      ).toBe('account_created');
      // the application is closed to the applicant
      expect(
        (await pub('patch', '/hiring/applications/me', s.accessToken).send({ bio: 'x' })).status,
      ).toBe(409);

      // 4. the pandit's first login: roles, forced password change
      h.verifier.issue('tok-pandit', { uid, email: LOGIN_EMAIL, phoneVerified: false });
      const session = (await as('post', '/auth/session', 'tok-pandit').expect(200)).body;
      expect(session).toMatchObject({
        id: userId,
        roles: ['customer', 'pandit'],
        mustChangePassword: true,
        phoneVerified: false,
      });
      for (const path of ['/pandit/application', '/pandit/availability', '/pandit/training']) {
        const res = await as('get', path, 'tok-pandit');
        expect(res.status, path).toBe(403);
        expect(res.body.error.code).toBe('PASSWORD_CHANGE_REQUIRED');
      }
      expect((await as('put', '/pandit/application/bank', 'tok-pandit').send({})).status).toBe(403);
      expect((await as('get', '/me', 'tok-pandit').expect(200)).body.mustChangePassword).toBe(true);
      const notYet = await as('post', '/me/password-changed', 'tok-pandit');
      expect(notYet.status).toBe(409);
      expect(notYet.body.error.code).toBe('PASSWORD_NOT_CHANGED');
      h.firebase.simulateClientPasswordChange(uid); // the browser called updatePassword
      const done = (await as('post', '/me/password-changed', 'tok-pandit').expect(200)).body;
      expect(done.mustChangePassword).toBe(false);

      // 5. onboarding while the profile is at trial_puja: bank, training, policy, schedule all work
      const app = (await as('get', '/pandit/application', 'tok-pandit').expect(200)).body;
      expect(app).toMatchObject({
        id: panditId,
        status: 'trial_puja',
        fullName: 'Pt. Ramesh Sharma',
        isOnline: false,
      });
      // everything else came from the application; there is no map pin any more, so the pandit's own
      // base location is still to do (not an approval prerequisite)
      expect(app.checklist).toEqual({ complete: false, missing: ['serviceArea', 'bank'] });
      expect(app).toMatchObject({
        serviceLocation: null,
        serviceRadiusKm: null,
        serviceAddressText: 'Varanasi, Uttar Pradesh',
      });
      // the travel answers were carried over to the profile
      expect(h.pandits.store.profiles.find((p) => p.id === panditId)).toMatchObject({
        travelOutsideCity: true,
        travelOutsideIndia: false,
        travelRadiusKm: 250,
      });
      // at trial_puja the pandit can set the exact base location and radius
      const located = await as('patch', '/pandit/application', 'tok-pandit')
        .send({ serviceLocation: { latitude: 25.3176, longitude: 82.9739 }, serviceRadiusKm: 20 })
        .expect(200);
      expect(located.body.checklist.missing).toEqual(['bank']);
      expect(app.documents.map((d: { kind: string }) => d.kind).sort()).toEqual([
        'aadhaar',
        'pan',
        'photo',
      ]);
      expect(JSON.stringify(app)).not.toMatch(/ABCDE|PUBLC\d|storage_path|applications\//);
      const bank = await as('put', '/pandit/application/bank', 'tok-pandit')
        .send({
          accountHolder: 'Ramesh Sharma',
          accountNumber: '123456789012',
          ifsc: 'SBIN0001234',
        })
        .expect(200);
      expect(bank.body).toMatchObject({ last4: '9012', status: 'unverified' });
      // trial_puja still locks the screened fields
      expect(
        (await as('patch', '/pandit/application', 'tok-pandit').send({ fullName: 'Changed' }))
          .status,
      ).toBe(409);
      const availability = (await as('get', '/pandit/availability', 'tok-pandit').expect(200)).body;
      expect(availability.weekly).toEqual([
        { weekday: 1, start: '06:00', end: '12:00' },
        { weekday: 6, start: '06:00', end: '18:00' },
      ]);
      await as('post', `/pandit/training/modules/${mod.id}/video-complete`, 'tok-pandit').expect(
        200,
      );
      expect(
        (
          await as('post', `/pandit/training/modules/${mod.id}/quiz`, 'tok-pandit')
            .send({ answers: [{ questionId: 'q1', optionIndex: 1 }] })
            .expect(200)
        ).body.passed,
      ).toBe(true);
      const training = (await as('get', '/pandit/training', 'tok-pandit').expect(200)).body;
      for (const p of training.policies as { id: string }[])
        await as('post', `/pandit/policies/${p.id}/acknowledge`, 'tok-pandit').expect(200);
      expect(
        (await as('get', '/pandit/training', 'tok-pandit').expect(200)).body.prerequisitesMet,
      ).toBe(true);
      expect(
        (await as('put', '/pandit/availability/online', 'tok-pandit').send({ online: true }))
          .status,
      ).toBe(409); // not approved yet

      // 6. admin approves through the unchanged verification machine; the pandit goes online
      const approver = staffUser(['pandits.view', 'pandits.approve']);
      const approved = await as(
        'post',
        `/admin/pandits/${panditId}/transitions`,
        approver.token,
      ).send({ action: 'approve' });
      expect(approved.status).toBe(200);
      expect(approved.body.status).toBe('approved');
      expect(
        (
          await as('put', '/pandit/availability/online', 'tok-pandit')
            .send({ online: true })
            .expect(200)
        ).body.isOnline,
      ).toBe(true);
      const profile = h.pandits.store.profiles.find((p) => p.id === panditId)!;
      expect(profile).toMatchObject({ status: 'approved', isOnline: true });
      // events: account_created first, then approve
      expect(
        h.pandits.store.events.filter((e) => e.panditId === panditId).map((e) => e.action),
      ).toEqual(['account_created', 'approve']);
      expect(h.verifier.claimWrites.some((c) => c.firebaseUid === uid)).toBe(true);
    });

    it('reset-password issues a new temporary password and forces another change', async () => {
      const root = adminUser();
      const s = await fillAndSubmit();
      await as('post', `/admin/hiring/${s.id}/transitions`, root.token)
        .send({ action: 'schedule_interview', scheduledAt: day(), meetUrl: MEET })
        .expect(200);
      const passed = (
        await as('post', `/admin/hiring/${s.id}/transitions`, root.token)
          .send({ action: 'pass' })
          .expect(200)
      ).body;
      for (const d of passed.documents as { id: string; kind: string }[]) {
        if (['photo', 'aadhaar', 'pan'].includes(d.kind))
          await as('patch', `/admin/hiring/${s.id}/documents/${d.id}`, root.token)
            .send({ review: 'accepted' })
            .expect(200);
      }
      const email = 'reset.pandit@example.com';
      const created = (
        await as('post', `/admin/hiring/${s.id}/create-account`, root.token)
          .send({ loginEmail: email })
          .expect(201)
      ).body;
      expect(created.temporaryPassword).toMatch(/^[A-HJ-NP-Za-hj-np-z2-9]{14}$/);
      h.identity.store.users.find((u) => u.id === created.userId)!.mustChangePassword = false;
      const reset = await as('post', `/admin/hiring/${s.id}/reset-password`, root.token)
        .send({})
        .expect(200);
      expect(reset.headers['cache-control']).toBe('no-store');
      expect(reset.body.temporaryPassword).toMatch(/^[A-HJ-NP-Za-hj-np-z2-9]{14}$/);
      expect(reset.body.temporaryPassword).not.toBe(created.temporaryPassword);
      expect(h.firebase.passwordOf(email)).toBe(reset.body.temporaryPassword);
      expect(h.identity.store.users.find((u) => u.id === created.userId)!.mustChangePassword).toBe(
        true,
      );
      expect(JSON.stringify(h.identity.store.audit)).not.toContain(reset.body.temporaryPassword);
      // an application without an account has nothing to reset
      const other = await fillAndSubmit();
      expect(
        (await as('post', `/admin/hiring/${other.id}/reset-password`, root.token).send({})).status,
      ).toBe(409);
    });
  });

  describe('retired self-service and pandit gates', () => {
    it('POST /pandit/application is 403 HIRING_REQUIRED for everyone', async () => {
      const uid = `plain-${++seq}`;
      h.verifier.issue(`tok-${uid}`, { uid, phoneVerified: true, phoneNumber: '+919876543210' });
      await as('post', '/auth/session', `tok-${uid}`).expect(200);
      const res = await as('post', '/pandit/application', `tok-${uid}`);
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('HIRING_REQUIRED');
    });

    it('/me/password-changed needs a session and is a no-op for a normal user', async () => {
      expect((await pub('post', '/me/password-changed')).status).toBe(401);
      const uid = `normal-${++seq}`;
      h.verifier.issue(`tok-${uid}`, { uid });
      await as('post', '/auth/session', `tok-${uid}`).expect(200);
      expect(
        (await as('post', '/me/password-changed', `tok-${uid}`).expect(200)).body
          .mustChangePassword,
      ).toBe(false);
    });
  });

  describe('account creation without Firebase admin access', () => {
    it('answers 503 AUTH_NOT_CONFIGURED and changes nothing', async () => {
      const h2 = await boot(undefined, new NotConfiguredAccountAdmin());
      try {
        const uid = 'admin-nofb';
        const u = h2.identity.users.seedUser(uid, ['customer', 'admin']);
        h2.verifier.issue('tok-admin', { uid });
        const app = h2.hiring.hiring.seed({ status: 'passed', fullName: 'Pt. X' });
        for (const kind of ['photo', 'aadhaar', 'pan'] as const) {
          h2.hiring.store.documents.push({
            id: `00000000-0000-4000-8000-00000000000${kind.length}`,
            applicationId: app.id,
            kind,
            storagePath: `applications/${app.id}/${kind}.jpg`,
            mimeType: 'image/jpeg',
            sizeBytes: 10,
            review: 'accepted',
            reviewNote: null,
            createdAt: new Date(),
          });
        }
        const res = await request(h2.server)
          .post(`${API}/admin/hiring/${app.id}/create-account`)
          .set(bearer('tok-admin'))
          .set('X-Forwarded-For', freshIp())
          .send({ loginEmail: LOGIN_EMAIL });
        expect(res.status).toBe(503);
        expect(res.body.error.code).toBe('AUTH_NOT_CONFIGURED');
        expect((await h2.hiring.hiring.findById(app.id))!.status).toBe('passed');
        expect(h2.identity.store.users.map((x) => x.id)).toEqual([u.id]);
      } finally {
        await h2.app.close();
      }
    });
  });
});

describe('Public hiring with a bot check (e2e)', () => {
  it('Turnstile enabled: no or a bad token is 400 CAPTCHA_FAILED, a good one creates the draft', async () => {
    const h = await boot({
      isEnabled: () => true,
      verify: (t) => Promise.resolve(t === 'good'),
    });
    try {
      const post = (body: object) =>
        request(h.server)
          .post(`${API}/hiring/applications`)
          .set('X-Forwarded-For', freshIp())
          .send(body);
      expect((await post({})).status).toBe(400);
      const bad = await post({ turnstileToken: 'bad' });
      expect(bad.status).toBe(400);
      expect(bad.body.error.code).toBe('CAPTCHA_FAILED');
      expect(h.hiring.store.applications).toHaveLength(0);
      expect((await post({ turnstileToken: 'good' })).status).toBe(201);
    } finally {
      await h.app.close();
    }
  });
});
