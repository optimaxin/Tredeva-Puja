import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { ENV } from '../src/config/config.module.js';
import { validateEnv } from '../src/config/env.js';

// Boots the real app wiring in APP_ENV=dev with NO database and NO Redis.
describe('App (e2e, dev mode without DB/Redis)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const env = validateEnv({ APP_ENV: 'dev', NODE_ENV: 'test', LOG_LEVEL: 'silent' });
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ENV)
      .useValue(env)
      .compile();
    app = moduleRef.createNestApplication({ bufferLogs: true });
    await configureApp(app, env);
  });

  afterAll(() => app.close());

  it('GET /health/live -> 200', async () => {
    const res = await request(app.getHttpServer()).get('/health/live').expect(200);
    expect(res.body).toEqual({ status: 'ok' });
  });

  it('GET /health/ready -> 503 with per-dependency status', async () => {
    const res = await request(app.getHttpServer()).get('/health/ready').expect(503);
    expect(res.body).toEqual({
      status: 'unavailable',
      checks: { database: { status: 'skipped' }, redis: { status: 'skipped' } },
    });
  });

  it('health endpoints are not under the /api/v1 prefix', async () => {
    await request(app.getHttpServer()).get('/api/v1/health/live').expect(404);
  });

  it('GET /api/v1/meta returns name, version, env', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/meta').expect(200);
    expect(res.body).toEqual({
      name: 'tredeva-puja-api',
      version: expect.stringMatching(/^\d+\.\d+\.\d+/),
      env: 'dev',
      apps: {
        android: { minVersion: null, storeUrl: null },
        ios: { minVersion: null, storeUrl: null },
      },
    });
  });

  it('echoes a supplied X-Request-Id and generates one otherwise', async () => {
    const withId = await request(app.getHttpServer())
      .get('/api/v1/meta')
      .set('X-Request-Id', 'client-id-123')
      .expect(200);
    expect(withId.headers['x-request-id']).toBe('client-id-123');

    const generated = await request(app.getHttpServer()).get('/api/v1/meta').expect(200);
    expect(generated.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it.each(['/definitely-not-a-route', '/api/v1/definitely-not-a-route'])(
    'unknown route %s -> standard error shape',
    async (path) => {
      const res = await request(app.getHttpServer())
        .get(path)
        .set('X-Request-Id', 'req-404')
        .expect(404);
      expect(res.headers['content-type']).toMatch(/application\/json/);
      expect(res.body).toEqual({
        error: { code: 'NOT_FOUND', message: `Cannot GET ${path}`, requestId: 'req-404' },
      });
    },
  );

  it('serves OpenAPI JSON with /api/v1/meta and a Swagger UI', async () => {
    const res = await request(app.getHttpServer()).get('/api/docs-json').expect(200);
    expect(res.body.openapi).toMatch(/^3\./);
    expect(Object.keys(res.body.paths)).toEqual(
      expect.arrayContaining(['/api/v1/meta', '/health/live', '/health/ready']),
    );
    expect(res.body.paths['/metrics']).toBeUndefined();
    await request(app.getHttpServer()).get('/api/docs').expect(200);
  });

  it('GET /metrics exposes Prometheus metrics (open in dev without a token)', async () => {
    await request(app.getHttpServer()).get('/api/v1/meta');
    const res = await request(app.getHttpServer()).get('/metrics').expect(200);
    expect(res.headers['content-type']).toMatch(/text\/plain/);
    expect(res.text).toContain('process_cpu_user_seconds_total');
    expect(res.text).toMatch(/http_request_duration_seconds_count\{[^}]*route="\/api\/v1\/meta"/);
  });

  it('sets security headers and honours CORS origins', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/meta')
      .set('Origin', 'http://localhost:3000')
      .expect(200);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['access-control-allow-origin']).toBe('http://localhost:3000');

    const denied = await request(app.getHttpServer())
      .get('/api/v1/meta')
      .set('Origin', 'https://evil.example')
      .expect(200);
    expect(denied.headers['access-control-allow-origin']).toBeUndefined();
  });
});

describe('Rate limiting (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const env = validateEnv({ APP_ENV: 'dev', NODE_ENV: 'test', RATE_LIMIT_MAX: '2' });
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ENV)
      .useValue(env)
      .compile();
    app = moduleRef.createNestApplication({ bufferLogs: true });
    await configureApp(app, env);
  });

  afterAll(() => app.close());

  it('returns 429 in the standard error shape once the limit is hit, but never for health', async () => {
    const server = app.getHttpServer();
    await request(server).get('/api/v1/meta').expect(200);
    await request(server).get('/api/v1/meta').expect(200);
    const res = await request(server).get('/api/v1/meta').expect(429);
    expect(res.body.error).toMatchObject({ code: 'TOO_MANY_REQUESTS' });
    expect(res.headers['retry-after']).toBeDefined();

    for (let i = 0; i < 5; i++) {
      await request(server).get('/health/live').expect(200);
    }
  });
});
