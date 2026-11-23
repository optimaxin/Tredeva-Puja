import { Writable } from 'node:stream';
import { pino } from 'pino';
import { validateEnv } from '../../config/env.js';
import { buildLoggerParams, REDACT_PATHS } from './logger.config.js';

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
});
