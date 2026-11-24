import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { ENV } from '../src/config/config.module.js';
import { validateEnv } from '../src/config/env.js';
import { FakeTokenVerifier } from '../src/modules/auth/testing/fake-token-verifier.js';
import { CLAIMS_WRITER, TOKEN_VERIFIER } from '../src/modules/auth/token-verifier.js';
import { InMemoryFileStorage } from '../src/modules/pandits/storage/in-memory-file-storage.js';
import {
  NotConfiguredFileStorage,
  PRIVATE_FILE_STORAGE,
  type PrivateFileStorage,
} from '../src/modules/pandits/storage/private-file-storage.js';
import { PANDITS_REPOSITORY } from '../src/modules/pandits/repositories/pandits.repository.js';
import { TRAINING_REPOSITORY } from '../src/modules/pandits/repositories/training.repository.js';
import { createInMemoryPandits } from '../src/modules/pandits/testing/in-memory.js';
import { JPEG, PDF, PNG } from '../src/modules/pandits/testing/kit.js';
import { ADDRESSES_REPOSITORY } from '../src/modules/users/repositories/addresses.repository.js';
import { AUDIT_REPOSITORY } from '../src/modules/users/repositories/audit.repository.js';
import { FAMILY_MEMBERS_REPOSITORY } from '../src/modules/users/repositories/family-members.repository.js';
import { USERS_REPOSITORY } from '../src/modules/users/repositories/users.repository.js';
import { createInMemoryIdentity } from '../src/modules/users/testing/in-memory.js';

// Production wiring (configureApp, global guards, filters, raw upload parser, throttler) with a
// fake Firebase verifier, an in-memory bucket and in-memory repositories.

const API = '/api/v1';

interface Harness {
  app: INestApplication;
  server: ReturnType<INestApplication['getHttpServer']>;
  verifier: FakeTokenVerifier;
  identity: ReturnType<typeof createInMemoryIdentity>;
  mem: ReturnType<typeof createInMemoryPandits>;
  storage: InMemoryFileStorage;
}

async function boot(storageOverride?: PrivateFileStorage): Promise<Harness> {
  const env = validateEnv({
    APP_ENV: 'dev',
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    RATE_LIMIT_MAX: '100000',
  });
  const verifier = new FakeTokenVerifier();
  const identity = createInMemoryIdentity();
  const mem = createInMemoryPandits(identity.store);
  const storage = new InMemoryFileStorage();
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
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
    .useValue(mem.pandits)
    .overrideProvider(TRAINING_REPOSITORY)
    .useValue(mem.training)
    .overrideProvider(PRIVATE_FILE_STORAGE)
    .useValue(storageOverride ?? storage)
    .compile();
  const app = moduleRef.createNestApplication({ bufferLogs: true });
  await configureApp(app, env);
  return { app, server: app.getHttpServer(), verifier, identity, mem, storage };
}

let ip = 0;
const freshIp = () => `10.2.${Math.floor(ip / 250)}.${(ip++ % 250) + 1}`;
const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });
const when = () => new Date(Date.now() + 86_400_000).toISOString();
const MEET = 'https://meet.google.com/abc-defg-hij';
const day = (n: number) =>
  new Date(Date.now() + n * 86_400_000 + 5.5 * 3_600_000).toISOString().slice(0, 10);

describe('Pandit onboarding API (e2e)', () => {
  let h: Harness;
  let seq = 0;
  /** Pandit profiles exist only after an admin created the account: tests seed them directly. */
  const ids = new Map<string, string>();
  async function start(token: string): Promise<void> {
    const id = ids.get(token);
    if (!id) throw new Error('unknown token');
    if (!(await h.mem.pandits.findByUserId(id))) h.mem.pandits.seed(id);
  }

  beforeAll(async () => {
    h = await boot();
  });
  afterAll(() => h.app.close());

  /** A signed-in user with an OTP-verified phone (phone sign-in). */
  async function signUp(label: string, phoneVerified = true) {
    const uid = `${label}-${++seq}`;
    h.verifier.issue(`tok-${uid}`, {
      uid,
      phoneVerified,
      phoneNumber: phoneVerified ? '+919876543210' : undefined,
      email: `${uid}@example.com`,
    });
    const res = await request(h.server)
      .post(`${API}/auth/session`)
      .set(bearer(`tok-${uid}`))
      .set('X-Forwarded-For', freshIp())
      .expect(200);
    ids.set(`tok-${uid}`, (res.body as { id: string }).id);
    return { token: `tok-${uid}`, id: (res.body as { id: string }).id, uid };
  }

  function admin() {
    const uid = `admin-${++seq}`;
    const u = h.identity.users.seedUser(uid, ['customer', 'admin']);
    h.verifier.issue(`tok-${uid}`, { uid });
    return { token: `tok-${uid}`, id: u.id };
  }

  const get = (path: string, token: string) =>
    request(h.server).get(`${API}${path}`).set(bearer(token)).set('X-Forwarded-For', freshIp());
  const post = (path: string, token: string, body?: object) =>
    request(h.server)
      .post(`${API}${path}`)
      .set(bearer(token))
      .set('X-Forwarded-For', freshIp())
      .send(body);
  const patch = (path: string, token: string, body: object) =>
    request(h.server)
      .patch(`${API}${path}`)
      .set(bearer(token))
      .set('X-Forwarded-For', freshIp())
      .send(body);
  const put = (path: string, token: string, body: object) =>
    request(h.server)
      .put(`${API}${path}`)
      .set(bearer(token))
      .set('X-Forwarded-For', freshIp())
      .send(body);
  const upload = (kind: string, token: string, bytes: Buffer, type: string) =>
    request(h.server)
      .put(`${API}/pandit/application/documents/${kind}`)
      .set(bearer(token))
      .set('X-Forwarded-For', freshIp())
      .set('Content-Type', type)
      .send(bytes);

  async function fill(token: string) {
    const n = ++seq;
    await start(token);
    await patch('/pandit/application', token, {
      fullName: 'Pt. Ramesh Sharma',
      dateOfBirth: '1985-04-12',
      gender: 'male',
      education: [{ degree: 'Shastri', institution: 'BHU', year: 2005 }],
      experienceYears: 12,
      specializations: ['satyanarayan-katha', 'havan'],
      languages: ['hi', 'sa'],
      serviceLocation: { latitude: 25.3176, longitude: 82.9739 },
      serviceRadiusKm: 15,
      serviceAddressText: 'Varanasi',
      panNumber: `ABCDE${String(n).padStart(4, '0')}F`,
      aadhaarNumber: `2345${String(n).padStart(8, '0')}`,
    }).expect(200);
    await upload('photo', token, JPEG, 'image/jpeg').expect(201);
    await upload('aadhaar', token, PNG, 'image/png').expect(201);
    await upload('pan', token, PDF, 'application/pdf').expect(201);
    await put('/pandit/application/bank', token, {
      accountHolder: 'Ramesh Sharma',
      accountNumber: '123456789012',
      ifsc: 'sbin0001234',
    }).expect(200);
  }

  describe('access control', () => {
    it('every pandit and admin route is default-deny without a token', async () => {
      const uuid = '00000000-0000-4000-8000-000000000000';
      for (const [method, path] of [
        ['get', '/pandit/application'],
        ['post', '/pandit/application'],
        ['patch', '/pandit/application'],
        ['put', '/pandit/application/documents/photo'],
        ['delete', `/pandit/application/documents/${uuid}`],
        ['put', '/pandit/application/bank'],
        ['post', '/pandit/application/submit'],
        ['get', '/pandit/availability'],
        ['put', '/pandit/availability/weekly'],
        ['put', '/pandit/availability/blocked-dates'],
        ['put', '/pandit/availability/online'],
        ['get', '/pandit/training'],
        ['get', `/pandit/training/modules/${uuid}/quiz`],
        ['post', `/pandit/training/modules/${uuid}/video-complete`],
        ['post', `/pandit/training/modules/${uuid}/quiz`],
        ['post', `/pandit/policies/${uuid}/acknowledge`],
        ['get', '/admin/pandits'],
        ['get', '/admin/pandits/counts'],
        ['get', `/admin/pandits/${uuid}`],
        ['get', `/admin/pandits/${uuid}/documents/${uuid}/url`],
        ['patch', `/admin/pandits/${uuid}/documents/${uuid}`],
        ['put', `/admin/pandits/${uuid}/bank/status`],
        ['post', `/admin/pandits/${uuid}/transitions`],
      ] as const) {
        const res = await request(h.server)
          [method](`${API}${path}`)
          .set('X-Forwarded-For', freshIp());
        expect(res.status, `${method} ${path}`).toBe(401);
        expect(res.body.error.code).toBe('UNAUTHENTICATED');
      }
    });

    it('pandit routes are not phone-gated: admin-created pandits have no OTP-verified phone', async () => {
      const u = await signUp('nophone', false);
      await start(u.token);
      for (const path of ['/pandit/application', '/pandit/availability', '/pandit/training']) {
        const res = await get(path, u.token);
        expect(res.status, path).toBe(200);
      }
    });

    it('a user who must change a temporary password is refused on every pandit route', async () => {
      const u = await signUp('mustchange');
      await start(u.token);
      h.identity.store.users.find((x) => x.id === u.id)!.mustChangePassword = true;
      for (const path of ['/pandit/application', '/pandit/availability', '/pandit/training']) {
        const res = await get(path, u.token);
        expect(res.status, path).toBe(403);
        expect(res.body.error.code).toBe('PASSWORD_CHANGE_REQUIRED');
      }
      // /me stays open so the UI can show the change-password screen
      expect((await get('/me', u.token)).status).toBe(200);
    });

    it('customers and pandit applicants cannot reach the admin routes (403 FORBIDDEN)', async () => {
      const u = await signUp('cust');
      await fill(u.token);
      for (const path of ['/admin/pandits', '/admin/pandits/counts']) {
        const res = await get(path, u.token);
        expect(res.status, path).toBe(403);
        expect(res.body.error.code).toBe('FORBIDDEN');
      }
    });

    it('an approved pandit is still not an admin', async () => {
      const u = await signUp('apr');
      const rec = h.mem.pandits.seed(u.id, { status: 'approved' });
      h.identity.users.seedUser('ignored', ['pandit']);
      await h.identity.users.grantRole(u.id, 'pandit', u.id);
      expect(rec.status).toBe('approved');
      expect((await get('/admin/pandits', u.token)).status).toBe(403);
    });

    it('responses are never cached', async () => {
      const u = await signUp('cache');
      await start(u.token);
      const res = await get('/pandit/application', u.token);
      expect(res.headers['cache-control']).toBe('no-store');
    });
  });

  describe('application', () => {
    it('404 before the account exists; POST is retired (403 HIRING_REQUIRED); GET returns the created profile', async () => {
      const u = await signUp('start');
      const missing = await get('/pandit/application', u.token);
      expect(missing.status).toBe(404);
      expect(missing.body.error.code).toBe('APPLICATION_NOT_FOUND');
      const retired = await post('/pandit/application', u.token);
      expect(retired.status).toBe(403);
      expect(retired.body.error.code).toBe('HIRING_REQUIRED');
      expect((await get('/pandit/application', u.token)).status).toBe(404); // POST created nothing
      await start(u.token);
      const mine = await get('/pandit/application', u.token);
      expect(mine.status).toBe(200);
      expect(mine.body).toMatchObject({ status: 'pending', checklist: { complete: false } });
    });

    it('PATCH validates strictly (400 VALIDATION_ERROR with field paths)', async () => {
      const u = await signUp('val');
      await start(u.token);
      for (const body of [
        {},
        { status: 'approved' },
        { panNumber: 'bad' },
        { aadhaarNumber: '12' },
        { specializations: ['nope'] },
        { serviceLocation: { latitude: 1, longitude: 1 } },
        { dateOfBirth: '2020-01-01' },
      ]) {
        const res = await patch('/pandit/application', u.token, body);
        expect(res.status, JSON.stringify(body)).toBe(400);
        expect(res.body.error.code).toBe('VALIDATION_ERROR');
      }
    });

    it('never returns the PAN, the Aadhaar number or the account number', async () => {
      const u = await signUp('pii');
      await fill(u.token);
      const res = await get('/pandit/application', u.token).expect(200);
      const text = JSON.stringify(res.body);
      expect(text).not.toMatch(/ABCDE\d{4}F/);
      expect(text).not.toContain('123456789012');
      expect(text).not.toMatch(/2345\d{8}/);
      expect(res.body.panLast4).toMatch(/^\d{3}F$/);
      expect(res.body).toMatchObject({
        aadhaarProvided: true,
        bank: { last4: '9012', ifsc: 'SBIN0001234' },
      });
      expect(res.body.checklist).toEqual({ complete: true, missing: [] });
    });

    it('409 DUPLICATE_IDENTITY for a PAN used by someone else, without naming them', async () => {
      const a = await signUp('dupa');
      const b = await signUp('dupb');
      await start(a.token);
      await start(b.token);
      await patch('/pandit/application', a.token, { panNumber: 'ZZZZZ9999Z' }).expect(200);
      const res = await patch('/pandit/application', b.token, { panNumber: 'zzzzz9999z' });
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('DUPLICATE_IDENTITY');
      expect(JSON.stringify(res.body)).not.toContain(a.id);
    });
  });

  describe('document upload (raw body)', () => {
    it('stores the file privately and returns a summary without the storage path', async () => {
      const u = await signUp('doc');
      await start(u.token);
      const before = h.storage.objects.size;
      const res = await upload('photo', u.token, JPEG, 'image/jpeg');
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        kind: 'photo',
        mimeType: 'image/jpeg',
        review: 'uploaded',
        sizeBytes: JPEG.length,
      });
      expect(JSON.stringify(res.body)).not.toMatch(/storage|path|\.jpg/);
      expect(h.storage.objects.size).toBe(before + 1);
    });

    it('accepts a content type with parameters? no: only the exact allowed types are parsed', async () => {
      const u = await signUp('ct');
      await start(u.token);
      const res = await upload('photo', u.token, JPEG, 'text/plain');
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('UNSUPPORTED_FILE_TYPE');
    });

    it('400 UNSUPPORTED_FILE_TYPE when the bytes are not what the header claims', async () => {
      const u = await signUp('lie');
      await start(u.token);
      const exe = Buffer.from('MZ\x90\x00\x03\x00\x00\x00 not an image at all');
      const res = await upload('photo', u.token, exe, 'image/jpeg');
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('UNSUPPORTED_FILE_TYPE');
      expect((await upload('photo', u.token, PNG, 'image/jpeg')).status).toBe(400);
    });

    it('400 for a JSON body or an empty body instead of a file', async () => {
      const u = await signUp('json');
      await start(u.token);
      const json = await request(h.server)
        .put(`${API}/pandit/application/documents/photo`)
        .set(bearer(u.token))
        .set('X-Forwarded-For', freshIp())
        .send({ hello: 'world' });
      expect(json.status).toBe(400);
      expect(json.body.error.code).toBe('UNSUPPORTED_FILE_TYPE');
      const empty = await upload('photo', u.token, Buffer.alloc(0), 'image/jpeg');
      expect(empty.status).toBe(400);
    });

    it('413 FILE_TOO_LARGE above 5 MB, in the standard envelope, and nothing is stored', async () => {
      const u = await signUp('big');
      await start(u.token);
      const before = h.storage.objects.size;
      const big = Buffer.concat([JPEG, Buffer.alloc(5 * 1024 * 1024 + 10, 7)]);
      const res = await upload('photo', u.token, big, 'image/jpeg');
      expect(res.status).toBe(413);
      expect(res.body.error).toMatchObject({
        code: 'FILE_TOO_LARGE',
        requestId: expect.any(String),
      });
      expect(h.storage.objects.size).toBe(before);
    });

    it('401 for an anonymous upload (the body is not even buffered)', async () => {
      const res = await request(h.server)
        .put(`${API}/pandit/application/documents/photo`)
        .set('X-Forwarded-For', freshIp())
        .set('Content-Type', 'image/jpeg')
        .send(JPEG);
      expect(res.status).toBe(401);
    });

    it('400 VALIDATION_ERROR for an unknown kind; DOCUMENT_LIMIT after 5; delete removes the object', async () => {
      const u = await signUp('lim');
      await start(u.token);
      expect((await upload('selfie', u.token, JPEG, 'image/jpeg')).status).toBe(400);
      let last = '';
      for (let i = 0; i < 5; i++) {
        last = (await upload('education', u.token, PDF, 'application/pdf').expect(201)).body
          .id as string;
      }
      const over = await upload('education', u.token, PDF, 'application/pdf');
      expect(over.status).toBe(409);
      expect(over.body.error.code).toBe('DOCUMENT_LIMIT');
      const objects = h.storage.objects.size;
      await request(h.server)
        .delete(`${API}/pandit/application/documents/${last}`)
        .set(bearer(u.token))
        .set('X-Forwarded-For', freshIp())
        .expect(204);
      expect(h.storage.objects.size).toBe(objects - 1);
      const gone = await request(h.server)
        .delete(`${API}/pandit/application/documents/${last}`)
        .set(bearer(u.token))
        .set('X-Forwarded-For', freshIp());
      expect(gone.status).toBe(404);
      expect(gone.body.error.code).toBe('DOCUMENT_NOT_FOUND');
    });

    it('?replace swaps a multi-document file', async () => {
      const u = await signUp('rep');
      await start(u.token);
      const first = (await upload('other', u.token, PDF, 'application/pdf').expect(201)).body
        .id as string;
      const res = await request(h.server)
        .put(`${API}/pandit/application/documents/other?replace=${first}`)
        .set(bearer(u.token))
        .set('X-Forwarded-For', freshIp())
        .set('Content-Type', 'image/png')
        .send(PNG);
      expect(res.status).toBe(201);
      expect(res.body.id).not.toBe(first);
      const app = (await get('/pandit/application', u.token)).body;
      expect(app.documents.filter((d: { kind: string }) => d.kind === 'other')).toHaveLength(1);
    });
  });

  describe('storage not configured (dev without Supabase keys)', () => {
    it('uploads answer 503 STORAGE_NOT_CONFIGURED and the rest of the API still works', async () => {
      const h2 = await boot(new NotConfiguredFileStorage());
      try {
        h2.verifier.issue('t', { uid: 'u-ns', phoneVerified: true, phoneNumber: '+919876543210' });
        const session = await request(h2.server)
          .post(`${API}/auth/session`)
          .set(bearer('t'))
          .set('X-Forwarded-For', freshIp())
          .expect(200);
        h2.mem.pandits.seed((session.body as { id: string }).id);
        const res = await request(h2.server)
          .put(`${API}/pandit/application/documents/photo`)
          .set(bearer('t'))
          .set('X-Forwarded-For', freshIp())
          .set('Content-Type', 'image/jpeg')
          .send(JPEG);
        expect(res.status).toBe(503);
        expect(res.body.error.code).toBe('STORAGE_NOT_CONFIGURED');
        await request(h2.server)
          .get(`${API}/pandit/application`)
          .set(bearer('t'))
          .set('X-Forwarded-For', freshIp())
          .expect(200);
      } finally {
        await h2.app.close();
      }
    });
  });

  describe('submit', () => {
    it('409 APPLICATION_INCOMPLETE with details.missing; then succeeds when complete', async () => {
      const u = await signUp('sub');
      await start(u.token);
      const res = await post('/pandit/application/submit', u.token);
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('APPLICATION_INCOMPLETE');
      expect(res.body.error.details.missing).toContain('photo');
      await fill2(u.token);
      const ok = await post('/pandit/application/submit', u.token);
      expect(ok.status).toBe(200);
      expect(ok.body.status).toBe('documents_submitted');
      expect(ok.body.submittedAt).toEqual(expect.any(String));
      // locked afterwards
      const locked = await patch('/pandit/application', u.token, { fullName: 'Changed' });
      expect(locked.status).toBe(409);
      expect(locked.body.error.code).toBe('APPLICATION_LOCKED');
      expect((await post('/pandit/application/submit', u.token)).status).toBe(409);
    });

    /** fill() without the POST /pandit/application (already created). */
    async function fill2(token: string) {
      const n = ++seq;
      await patch('/pandit/application', token, {
        fullName: 'Pt. Test',
        dateOfBirth: '1980-01-01',
        education: [{ degree: 'MA', institution: 'U', year: 2000 }],
        experienceYears: 3,
        specializations: ['havan'],
        languages: ['hi'],
        serviceLocation: { latitude: 20, longitude: 80 },
        serviceRadiusKm: 5,
        panNumber: `QWERT${String(n).padStart(4, '0')}Z`,
        aadhaarNumber: `3456${String(n).padStart(8, '0')}`,
      }).expect(200);
      await upload('photo', token, JPEG, 'image/jpeg').expect(201);
      await upload('aadhaar', token, JPEG, 'image/jpeg').expect(201);
      await upload('pan', token, JPEG, 'image/jpeg').expect(201);
      await put('/pandit/application/bank', token, {
        accountHolder: 'T',
        accountNumber: '111122223333',
        ifsc: 'HDFC0000001',
      }).expect(200);
    }
  });

  describe('end to end: apply -> review -> approve -> go online', () => {
    it('walks the whole journey over HTTP', async () => {
      const mod = h.mem.training.seedModule({
        slug: 'journey-basics',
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
      const policy = h.mem.training.seedPolicy({
        kind: 'code_of_conduct',
        titleEn: 'Code of conduct',
        version: 1,
      });
      try {
        const p = await signUp('journey');
        const a = admin();
        await fill(p.token);

        // training is open to the applicant while they wait
        const overview = (await get('/pandit/training', p.token).expect(200)).body;
        expect(overview.prerequisitesMet).toBe(false);
        expect(JSON.stringify(overview)).not.toMatch(/correct/i);
        const quiz = (await get(`/pandit/training/modules/${mod.id}/quiz`, p.token).expect(200))
          .body;
        expect(JSON.stringify(quiz)).not.toMatch(/correct/i);

        const submitted = (await post('/pandit/application/submit', p.token).expect(200)).body;
        expect(submitted.status).toBe('documents_submitted');
        const panditId = submitted.id as string;

        // admin queue
        const queue = (await get('/admin/pandits?status=documents_submitted', a.token).expect(200))
          .body;
        expect(queue.items.map((r: { id: string }) => r.id)).toContain(panditId);
        expect(
          (await get('/admin/pandits/counts', a.token).expect(200)).body.counts.documents_submitted,
        ).toBeGreaterThanOrEqual(1);
        const detail = (await get(`/admin/pandits/${panditId}`, a.token).expect(200)).body;
        expect(detail.documents).toHaveLength(3);
        expect(detail.availableActions).toEqual([
          'request_changes',
          'schedule_interview',
          'reject',
        ]);
        expect(detail.user.phone).toMatch(/\*/);

        // document viewer: signed URL, audited
        const doc = detail.documents[0];
        const url = (
          await get(`/admin/pandits/${panditId}/documents/${doc.id}/url`, a.token).expect(200)
        ).body;
        expect(url.url).toMatch(/^https:\/\/storage\.test\//);
        expect(
          h.identity.store.audit.some(
            (r) => r.action === 'pandit.document.view' && r.actorUserId === a.id,
          ),
        ).toBe(true);
        for (const d of detail.documents) {
          await patch(`/admin/pandits/${panditId}/documents/${d.id}`, a.token, {
            review: 'accepted',
          }).expect(200);
        }
        await put(`/admin/pandits/${panditId}/bank/status`, a.token, { status: 'verified' }).expect(
          200,
        );

        // approving too early is refused
        const early = await post(`/admin/pandits/${panditId}/transitions`, a.token, {
          action: 'approve',
        });
        expect(early.status).toBe(409);
        expect(early.body.error.code).toBe('INVALID_TRANSITION');

        // interview
        const bad = await post(`/admin/pandits/${panditId}/transitions`, a.token, {
          action: 'schedule_interview',
          meetUrl: MEET,
        });
        expect(bad.status).toBe(400);
        const scheduled = await post(`/admin/pandits/${panditId}/transitions`, a.token, {
          action: 'schedule_interview',
          scheduledAt: when(),
          meetUrl: MEET,
          note: 'Please keep your Aadhaar ready',
        });
        expect(scheduled.status).toBe(200);
        expect(scheduled.body.status).toBe('interview_scheduled');
        // the pandit sees their interview
        expect(
          (await get('/pandit/application', p.token).expect(200)).body.interview,
        ).toMatchObject({ meetUrl: MEET });
        await post(`/admin/pandits/${panditId}/transitions`, a.token, {
          action: 'pass_interview',
        }).expect(200);

        // prerequisites
        const blocked = await post(`/admin/pandits/${panditId}/transitions`, a.token, {
          action: 'approve',
        });
        expect(blocked.status).toBe(409);
        expect(blocked.body.error.code).toBe('APPROVAL_PREREQUISITES_UNMET');
        expect(blocked.body.error.details.missing).toEqual(
          expect.arrayContaining(['training:journey-basics', 'policy:code_of_conduct']),
        );

        // the pandit does the training
        await post(`/pandit/training/modules/${mod.id}/video-complete`, p.token).expect(200);
        const wrong = (
          await post(`/pandit/training/modules/${mod.id}/quiz`, p.token, {
            answers: [{ questionId: 'q1', optionIndex: 0 }],
          }).expect(200)
        ).body;
        expect(wrong).toEqual({ scorePercent: 0, passed: false, attempts: 1 });
        const right = (
          await post(`/pandit/training/modules/${mod.id}/quiz`, p.token, {
            answers: [{ questionId: 'q1', optionIndex: 1 }],
          }).expect(200)
        ).body;
        expect(right).toEqual({ scorePercent: 100, passed: true, attempts: 2 });
        const ack = await post(`/pandit/policies/${policy.id}/acknowledge`, p.token)
          .set('User-Agent', 'e2e-agent')
          .expect(200);
        expect(ack.body.acknowledgedAt).toEqual(expect.any(String));
        expect(h.mem.store.acks.at(-1)).toMatchObject({ ua: 'e2e-agent' });
        expect((await get('/pandit/training', p.token)).body.prerequisitesMet).toBe(true);

        // not approved yet: cannot go online
        const early2 = await put('/pandit/availability/online', p.token, { online: true });
        expect(early2.status).toBe(409);
        expect(early2.body.error.code).toBe('NOT_APPROVED');

        // approval
        const approved = await post(`/admin/pandits/${panditId}/transitions`, a.token, {
          action: 'approve',
          note: 'Welcome',
        });
        expect(approved.status).toBe(200);
        expect(approved.body).toMatchObject({ status: 'approved', isOnline: false });
        expect(approved.body.events.map((e: { action: string }) => e.action)).toEqual([
          'approve',
          'pass_interview',
          'schedule_interview',
          'submit',
        ]);
        expect((await get('/me', p.token).expect(200)).body.roles).toContain('pandit');
        expect(h.verifier.claimWrites.at(-1)!.roles).toContain('pandit');

        // availability: schedule first, then online
        const noSched = await put('/pandit/availability/online', p.token, { online: true });
        expect(noSched.status).toBe(409);
        expect(noSched.body.error.code).toBe('NO_SCHEDULE');
        await put('/pandit/availability/weekly', p.token, {
          windows: [{ weekday: 1, start: '06:00', end: '12:00' }],
        }).expect(200);
        await put('/pandit/availability/blocked-dates', p.token, {
          dates: [{ date: day(3), reason: 'Family event' }],
        }).expect(200);
        expect(
          (await put('/pandit/availability/online', p.token, { online: true }).expect(200)).body,
        ).toEqual({ isOnline: true });
        const av = (await get('/pandit/availability', p.token).expect(200)).body;
        expect(av.isOnline).toBe(true);
        expect(av.weekly).toEqual([{ weekday: 1, start: '06:00', end: '12:00' }]);
        expect(av.blockedDates).toEqual([{ date: day(3), reason: 'Family event' }]);

        // after approval only a few fields can change
        expect(
          (await patch('/pandit/application', p.token, { bio: 'Now serving Varanasi' })).status,
        ).toBe(200);
        expect((await patch('/pandit/application', p.token, { fullName: 'Other' })).status).toBe(
          409,
        );

        // suspension takes the role away and forces offline
        await post(`/admin/pandits/${panditId}/transitions`, a.token, {
          action: 'suspend',
          note: 'Under review',
        }).expect(200);
        expect((await get('/me', p.token).expect(200)).body.roles).not.toContain('pandit');
        expect((await get('/pandit/availability', p.token).expect(200)).body.isOnline).toBe(false);
        expect((await put('/pandit/availability/online', p.token, { online: true })).status).toBe(
          409,
        );

        // every admin mutation is in the audit log
        const actions = h.identity.store.audit
          .filter((r) => r.targetId === panditId)
          .map((r) => r.action);
        expect(actions).toEqual(
          expect.arrayContaining([
            'pandit.schedule_interview',
            'pandit.pass_interview',
            'pandit.approve',
            'pandit.suspend',
            'pandit.bank.status',
          ]),
        );
        expect(
          h.identity.store.audit.filter((r) => r.action === 'pandit.document.review'),
        ).toHaveLength(3);
      } finally {
        h.mem.store.modules = [];
        h.mem.store.policies = [];
      }
    });
  });

  describe('admin API', () => {
    it('validates ids, statuses and bodies', async () => {
      const a = admin();
      expect((await get('/admin/pandits/not-a-uuid', a.token)).status).toBe(400);
      expect((await get('/admin/pandits?status=bogus', a.token)).status).toBe(400);
      expect((await get('/admin/pandits?cursor=garbage!!', a.token)).body.error.code).toBe(
        'INVALID_CURSOR',
      );
      const missing = await get('/admin/pandits/00000000-0000-4000-8000-000000000000', a.token);
      expect(missing.status).toBe(404);
      expect(missing.body.error.code).toBe('APPLICATION_NOT_FOUND');
      const p = h.mem.pandits.seed((await signUp('adm')).id);
      for (const body of [
        {},
        { action: 'submit' },
        { action: 'explode' },
        { action: 'reject' },
        { action: 'approve', extra: 1 },
      ]) {
        const res = await post(`/admin/pandits/${p.id}/transitions`, a.token, body);
        expect(res.status, JSON.stringify(body)).toBe(400);
        expect(res.body.error.code).toBe('VALIDATION_ERROR');
      }
    });

    it('INVALID_TRANSITION carries from/action in the details', async () => {
      const a = admin();
      const p = h.mem.pandits.seed((await signUp('inv')).id, { status: 'deactivated' });
      const res = await post(`/admin/pandits/${p.id}/transitions`, a.token, {
        action: 'reinstate',
      });
      expect(res.status).toBe(409);
      expect(res.body.error).toMatchObject({
        code: 'INVALID_TRANSITION',
        details: { from: 'deactivated', action: 'reinstate' },
      });
    });

    it('the queue paginates with an opaque cursor', async () => {
      const a = admin();
      for (let i = 0; i < 4; i++)
        h.mem.pandits.seed((await signUp(`pg${i}`)).id, { status: 'trial_puja' });
      const p1 = (await get('/admin/pandits?status=trial_puja&limit=3', a.token).expect(200)).body;
      expect(p1.items).toHaveLength(3);
      const p2 = (
        await get(
          `/admin/pandits?status=trial_puja&limit=3&cursor=${p1.nextCursor}`,
          a.token,
        ).expect(200)
      ).body;
      expect(p2.items.length).toBeGreaterThanOrEqual(1);
      const ids = new Set([...p1.items, ...p2.items].map((r: { id: string }) => r.id));
      expect(ids.size).toBe(p1.items.length + p2.items.length);
    });

    it('a signed-URL request for another pandit’s document is a 404', async () => {
      const a = admin();
      const u1 = await signUp('own1');
      const u2 = await signUp('own2');
      await start(u1.token);
      await start(u2.token);
      const doc = (await upload('photo', u1.token, JPEG, 'image/jpeg').expect(201)).body
        .id as string;
      const p2 = (await get('/pandit/application', u2.token)).body.id as string;
      const res = await get(`/admin/pandits/${p2}/documents/${doc}/url`, a.token);
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('DOCUMENT_NOT_FOUND');
    });
  });

  describe('training and availability validation', () => {
    it('validates quiz bodies, ids and attempt limits', async () => {
      const u = await signUp('tv');
      await start(u.token);
      const mod = h.mem.training.seedModule({
        slug: 'tv-quiz',
        quiz: [
          { id: 'q1', text: { en: 'Q' }, options: [{ en: 'a' }, { en: 'b' }], correctIndex: 0 },
        ],
      });
      try {
        expect((await post(`/pandit/training/modules/${mod.id}/quiz`, u.token, {})).status).toBe(
          400,
        );
        expect(
          (
            await post(`/pandit/training/modules/${mod.id}/quiz`, u.token, {
              answers: [{ questionId: 'zz', optionIndex: 0 }],
            })
          ).status,
        ).toBe(400);
        expect((await get('/pandit/training/modules/bad/quiz', u.token)).status).toBe(400);
        expect(
          (await get('/pandit/training/modules/00000000-0000-4000-8000-000000000000/quiz', u.token))
            .body.error.code,
        ).toBe('MODULE_NOT_FOUND');
        for (let i = 0; i < 10; i++) {
          await post(`/pandit/training/modules/${mod.id}/quiz`, u.token, {
            answers: [{ questionId: 'q1', optionIndex: 1 }],
          }).expect(200);
        }
        const over = await post(`/pandit/training/modules/${mod.id}/quiz`, u.token, {
          answers: [{ questionId: 'q1', optionIndex: 0 }],
        });
        expect(over.status).toBe(429);
        expect(over.body.error.code).toBe('QUIZ_ATTEMPTS_EXHAUSTED');
      } finally {
        h.mem.store.modules = [];
      }
    });

    it('serves Hindi training copy when Accept-Language asks for it', async () => {
      const u = await signUp('hi');
      await start(u.token);
      h.mem.training.seedModule({
        slug: 'hi-mod',
        titleEn: 'Basics',
        titleHi: 'बुनियादी बातें',
        quiz: null,
      });
      try {
        const res = await get('/pandit/training', u.token)
          .set('Accept-Language', 'hi-IN,hi;q=0.9')
          .expect(200);
        expect(res.body.modules[0].title).toBe('बुनियादी बातें');
        const en = await get('/pandit/training', u.token).expect(200);
        expect(en.body.modules[0].title).toBe('Basics');
      } finally {
        h.mem.store.modules = [];
      }
    });

    it('rejects invalid schedules and past blocked dates', async () => {
      const u = await signUp('av');
      await start(u.token);
      expect(
        (
          await put('/pandit/availability/weekly', u.token, {
            windows: [{ weekday: 1, start: '09:00', end: '08:00' }],
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await put('/pandit/availability/weekly', u.token, {
            windows: [{ weekday: 9, start: '08:00', end: '09:00' }],
          })
        ).status,
      ).toBe(400);
      expect(
        (await put('/pandit/availability/blocked-dates', u.token, { dates: [{ date: day(-2) }] }))
          .status,
      ).toBe(400);
      expect((await put('/pandit/availability/online', u.token, { online: 'yes' })).status).toBe(
        400,
      );
    });
  });
});
