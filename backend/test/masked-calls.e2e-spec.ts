import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { ENV } from '../src/config/config.module.js';
import { validateEnv } from '../src/config/env.js';
import { FakeTokenVerifier } from '../src/modules/auth/testing/fake-token-verifier.js';
import { CLAIMS_WRITER, TOKEN_VERIFIER } from '../src/modules/auth/token-verifier.js';
import { MASKED_CALL_PROVIDER } from '../src/modules/calls/masked/masked-call.provider.js';
import { MASKED_CALL_REPOSITORY } from '../src/modules/calls/masked/masked-call.repository.js';
import { CALL_PARTY_PHONES } from '../src/modules/calls/masked/party-phones.js';
import {
  FakeMaskedCallProvider,
  InMemoryMaskedCallRepository,
} from '../src/modules/calls/testing/in-memory-masked-call.js';
import { STAFF_REPOSITORY } from '../src/modules/staff/repositories/staff.repository.js';
import { InMemoryStaffRepository } from '../src/modules/staff/testing/in-memory.js';
import { ADDRESSES_REPOSITORY } from '../src/modules/users/repositories/addresses.repository.js';
import { AUDIT_REPOSITORY } from '../src/modules/users/repositories/audit.repository.js';
import { FAMILY_MEMBERS_REPOSITORY } from '../src/modules/users/repositories/family-members.repository.js';
import { USERS_REPOSITORY } from '../src/modules/users/repositories/users.repository.js';
import { createInMemoryIdentity } from '../src/modules/users/testing/in-memory.js';

// Phase 12d over HTTP: the Exotel status webhook (token auth, JSON and form bodies) and the auth/validation of the call routes.
const API = '/api/v1';
const TOKEN = 'e2e-exotel-webhook-token-0123456789abcdef';
const NIL = '00000000-0000-4000-8000-000000000000';
let ip = 0;
const freshIp = () => `10.7.${Math.floor(ip / 250)}.${(ip++ % 250) + 1}`;

describe('Masked calls (e2e)', () => {
  let app: INestApplication;
  let server: ReturnType<INestApplication['getHttpServer']>;
  const repo = new InMemoryMaskedCallRepository();
  const verifier = new FakeTokenVerifier();
  const identity = createInMemoryIdentity();

  beforeAll(async () => {
    const env = validateEnv({
      APP_ENV: 'dev',
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      RATE_LIMIT_MAX: '100000',
      EXOTEL_ENABLED: 'true',
      EXOTEL_ACCOUNT_SID: 'tredeva1',
      EXOTEL_API_KEY: 'key',
      EXOTEL_API_TOKEN: 'secret',
      EXOTEL_CALLER_ID: '08012345678',
      EXOTEL_WEBHOOK_TOKEN: TOKEN,
      EXOTEL_STATUS_CALLBACK_URL: 'https://api.example.com/api/v1/webhooks/exotel/call-status',
    });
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
      .overrideProvider(STAFF_REPOSITORY)
      .useValue(new InMemoryStaffRepository(identity.store))
      .overrideProvider(MASKED_CALL_REPOSITORY)
      .useValue(repo)
      .overrideProvider(MASKED_CALL_PROVIDER)
      .useValue(new FakeMaskedCallProvider())
      .overrideProvider(CALL_PARTY_PHONES)
      .useValue({ phoneOf: () => Promise.resolve(null) })
      .compile();
    app = moduleRef.createNestApplication({ bufferLogs: true });
    await configureApp(app, env);
    server = app.getHttpServer();
  });
  afterAll(() => app.close());

  const hook = (query: string) =>
    request(server).post(`${API}/webhooks/exotel/call-status${query}`).set('X-Forwarded-For', freshIp());
  const seed = async () => {
    const row = await repo.create({
      bookingId: NIL,
      initiatorUserId: NIL,
      initiatorParty: 'customer',
      provider: 'exotel',
      now: new Date(),
    });
    await repo.setProviderCallId(row.id, `sid-${row.id.slice(0, 8)}`, new Date());
    return { id: row.id, sid: `sid-${row.id.slice(0, 8)}` };
  };
  const row = (id: string) => repo.rows.find((r) => r.id === id)!;

  it('refuses a missing or wrong token with 401 and changes nothing', async () => {
    const { id, sid } = await seed();
    for (const q of ['', '?token=wrong', `?token=${TOKEN}x`]) {
      const res = await hook(q).send({ CallSid: sid, Status: 'completed' });
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('INVALID_WEBHOOK');
    }
    expect(row(id).status).toBe('requested');
  });

  it('accepts the JSON callback and the form-encoded callback with the right token', async () => {
    const a = await seed();
    await hook(`?token=${TOKEN}`).send({ CallSid: a.sid, Status: 'completed', ConversationDuration: 61 }).expect(200);
    expect(row(a.id)).toMatchObject({ status: 'completed', durationSeconds: 61 });
    const b = await seed();
    await hook(`?token=${TOKEN}`)
      .type('form')
      .send({ CallSid: b.sid, Status: 'no-answer', CustomField: b.id })
      .expect(200);
    expect(row(b.id).status).toBe('no_answer');
  });

  it('acknowledges unknown calls and junk with 200 so Exotel stops retrying', async () => {
    await hook(`?token=${TOKEN}`).send({ CallSid: 'nobody', Status: 'completed' }).expect(200);
    await hook(`?token=${TOKEN}`).send({ junk: true }).expect(200);
  });

  it('the call routes need a login and a uuid', async () => {
    await request(server).post(`${API}/bookings/${NIL}/call/masked`).set('X-Forwarded-For', freshIp()).expect(401);
    await request(server).post(`${API}/pandit/jobs/${NIL}/call/masked`).set('X-Forwarded-For', freshIp()).expect(401);
    const uid = 'mc-user-1';
    identity.users.seedUser(uid, ['customer']);
    verifier.issue(`tok-${uid}`, { uid });
    await request(server)
      .post(`${API}/bookings/not-a-uuid/call/masked`)
      .set('X-Forwarded-For', freshIp())
      .set({ Authorization: `Bearer tok-${uid}` })
      .expect(400);
  });
});
