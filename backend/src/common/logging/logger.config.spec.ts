import { Writable } from 'node:stream';
import { pino } from 'pino';
import { validateEnv } from '../../config/env.js';
import { createServer } from 'node:http';
import { pinoHttp } from 'pino-http';
import { buildLoggerParams, REDACT_PATHS, redactUrl } from './logger.config.js';

describe('logger config', () => {
  it('redacts authorization and cookie headers in JSON logs', () => {
    let out = '';
    const stream = new Writable({
      write(chunk: Buffer, _enc, cb) {
        out += chunk.toString();
        cb();
      },
    });
    const logger = pino({ redact: { paths: REDACT_PATHS, censor: '[REDACTED]' } }, stream);
    logger.info({
      req: {
        id: 'r1',
        headers: { authorization: 'Bearer secret-token', cookie: 'sid=abc', host: 'x' },
      },
      res: { headers: { 'set-cookie': 'sid=abc' } },
    });
    expect(out).not.toContain('secret-token');
    expect(out).not.toContain('sid=abc');
    const line = JSON.parse(out) as { req: { headers: Record<string, string> } };
    expect(line.req.headers.authorization).toBe('[REDACTED]');
    expect(line.req.headers.cookie).toBe('[REDACTED]');
    expect(line.req.headers.host).toBe('x');
  });

  it('uses the request id, level from env, and no pretty transport in production', () => {
    const params = buildLoggerParams(validateEnv({ NODE_ENV: 'production', LOG_LEVEL: 'warn' }));
    const http = params.pinoHttp as {
      level: string;
      transport?: unknown;
      genReqId: (r: object) => string;
    };
    expect(http.level).toBe('warn');
    expect(http.transport).toBeUndefined();
    expect(http.genReqId({ id: 'abc' })).toBe('abc');
  });

  it('redactUrl hides secret query parameters and leaves other URLs alone', () => {
    expect(redactUrl('/api/v1/hiring/status?reference=TP-ABC234&token=SECRET')).not.toContain(
      'SECRET',
    );
    expect(redactUrl('/api/v1/hiring/status?reference=TP-ABC234&token=SECRET')).toContain(
      'reference=TP-ABC234',
    );
    expect(redactUrl('/x?token=a&password=b')).not.toMatch(/=a|=b/);
    expect(redactUrl('/x?cursor=abc')).toBe('/x?cursor=abc');
    expect(redactUrl('/x')).toBe('/x');
    expect(redactUrl(undefined)).toBeUndefined();
  });

  it('never writes the hiring token (header or query) to the request log', async () => {
    let out = '';
    const stream = new Writable({
      write(chunk: Buffer, _enc, cb) {
        out += chunk.toString();
        cb();
      },
    });
    const params = buildLoggerParams(validateEnv({ APP_ENV: 'dev', LOG_LEVEL: 'info' }));
    const opts = { ...(params.pinoHttp as object), transport: undefined } as Record<
      string,
      unknown
    >;
    const logger = pino({ redact: opts.redact as { paths: string[] } }, stream);
    const mw = pinoHttp({ ...opts, logger } as never);
    const server = createServer((req, res) => mw(req, res, () => res.end('ok')));
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const { port } = server.address() as { port: number };
    await fetch(
      `http://127.0.0.1:${port}/api/v1/hiring/status?reference=TP-ABC234&token=QUERYSECRET`,
      {
        headers: { 'x-hiring-token': 'HEADERSECRET' },
      },
    );
    await new Promise((r) => setTimeout(r, 50));
    await new Promise((r) => server.close(r));
    expect(out).toContain('/api/v1/hiring/status');
    expect(out).not.toContain('QUERYSECRET');
    expect(out).not.toContain('HEADERSECRET');
  });
});
