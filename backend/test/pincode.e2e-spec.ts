import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { ENV } from '../src/config/config.module.js';
import { validateEnv } from '../src/config/env.js';
import { FakeTokenVerifier } from '../src/modules/auth/testing/fake-token-verifier.js';
import { CLAIMS_WRITER, TOKEN_VERIFIER } from '../src/modules/auth/token-verifier.js';
import { ADDRESSES_REPOSITORY } from '../src/modules/users/repositories/addresses.repository.js';
import { AUDIT_REPOSITORY } from '../src/modules/users/repositories/audit.repository.js';
import { FAMILY_MEMBERS_REPOSITORY } from '../src/modules/users/repositories/family-members.repository.js';
import { USERS_REPOSITORY } from '../src/modules/users/repositories/users.repository.js';
import { createInMemoryIdentity } from '../src/modules/users/testing/in-memory.js';

// Production wiring (global guard, filters, throttler) with a fake Firebase verifier and a
// in-memory repositories and a stubbed India Post. No database is configured, so the PIN cache is skipped.

const API = '/api/v1';

describe('GET /geo/pincodes/:pincode (e2e)', () => {
  let app: INestApplication;
  let verifier: FakeTokenVerifier;
  const fetchMock = vi.fn();

  beforeAll(async () => {
    const env = validateEnv({ APP_ENV: 'dev', NODE_ENV: 'test', LOG_LEVEL: 'silent' });
    verifier = new FakeTokenVerifier();
    const mem = createInMemoryIdentity();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ENV)
      .useValue(env)
      .overrideProvider(TOKEN_VERIFIER)
      .useValue(verifier)
      .overrideProvider(CLAIMS_WRITER)
      .useValue(verifier)
      .overrideProvider(USERS_REPOSITORY)
      .useValue(mem.users)
      .overrideProvider(ADDRESSES_REPOSITORY)
      .useValue(mem.addresses)
      .overrideProvider(FAMILY_MEMBERS_REPOSITORY)
      .useValue(mem.familyMembers)
      .overrideProvider(AUDIT_REPOSITORY)
      .useValue(mem.audit)
      .compile();
    app = moduleRef.createNestApplication({ bufferLogs: true });
    await configureApp(app, env);
    mem.users.seedUser('pin-user', ['customer']);
    verifier.issue('tok', { uid: 'pin-user' });
  });
  afterAll(() => app.close());
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  const get = (path: string, token?: string) => {
    const req = request(app.getHttpServer()).get(`${API}${path}`);
    return token ? req.set('Authorization', `Bearer ${token}`) : req;
  };

  it('requires a signed-in user', async () => {
    const res = await get('/geo/pincodes/411001').expect(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects a malformed PIN with 400 VALIDATION_ERROR', async () => {
    const res = await get('/geo/pincodes/12345', 'tok').expect(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('returns the lookup, uncached by browsers', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify([
          {
            Status: 'Success',
            PostOffice: [{ Name: 'Camp', District: 'Pune', State: 'Maharashtra' }],
          },
        ]),
      ),
    );
    const res = await get('/geo/pincodes/411001', 'tok').expect(200);
    expect(res.body).toEqual({
      pincode: '411001',
      state: 'Maharashtra',
      district: 'Pune',
      places: ['Camp', 'Pune'],
      source: 'indiapost',
    });
    expect(res.headers['cache-control']).toMatch(/no-store/);
  });

  it('unknown PIN: 404 PINCODE_NOT_FOUND in the error envelope', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify([{ Status: 'Error', PostOffice: null }])),
    );
    const res = await get('/geo/pincodes/999999', 'tok').expect(404);
    expect(res.body.error.code).toBe('PINCODE_NOT_FOUND');
  });

  it('India Post down and no AWS key: 502 PINCODE_LOOKUP_UNAVAILABLE', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'));
    const res = await get('/geo/pincodes/411002', 'tok').expect(502);
    expect(res.body.error.code).toBe('PINCODE_LOOKUP_UNAVAILABLE');
  });
});
