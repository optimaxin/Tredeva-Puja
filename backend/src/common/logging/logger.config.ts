import type { IncomingMessage } from 'node:http';
import type { Params } from 'nestjs-pino';
import { stdSerializers } from 'pino';
import type { Env } from '../../config/env.schema.js';
import { getRequestId } from '../http/request-id.js';

/** Header/body paths that must never reach the logs. */
export const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-api-key"]',
  'req.headers["x-metrics-token"]',
  'req.headers["x-hiring-token"]',
  'res.headers["set-cookie"]',
];

/** Query parameters that carry secrets (the hiring status check accepts its token this way). */
const SECRET_QUERY_PARAMS = ['token', 'access_token', 'password'];

/** `/x?reference=A&token=SECRET` -> `/x?reference=A&token=%5BREDACTED%5D`. Leaves other URLs alone. */
export function redactUrl(url: string | undefined): string | undefined {
  if (!url || !url.includes('?')) return url;
  const [path, query = ''] = [url.slice(0, url.indexOf('?')), url.slice(url.indexOf('?') + 1)];
  const params = new URLSearchParams(query);
  let changed = false;
  for (const key of SECRET_QUERY_PARAMS) {
    if (params.has(key)) {
      params.set(key, '[REDACTED]');
      changed = true;
    }
  }
  return changed ? `${path}?${params.toString()}` : url;
}

const QUIET_PATHS = ['/health/live', '/health/ready', '/metrics'];

export function buildLoggerParams(env: Env): Params {
  const pretty = env.NODE_ENV === 'development';
  return {
    pinoHttp: {
      level: env.LOG_LEVEL,
      redact: { paths: REDACT_PATHS, censor: '[REDACTED]' },
      genReqId: (req: IncomingMessage) => getRequestId(req),
      customProps: (req: IncomingMessage) => ({ requestId: getRequestId(req) }),
      serializers: {
        // Same as the default request serializer, minus secrets in the query string.
        req: (req: Parameters<typeof stdSerializers.req>[0]) => {
          const base = stdSerializers.req(req);
          return { ...base, url: redactUrl(base.url) };
        },
        // Headers on responses are noise (and may hold cookies): keep only the status.
        res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
      },
      customLogLevel: (_req, res, err) => {
        if (err || res.statusCode >= 500) return 'error';
        if (res.statusCode >= 400) return 'warn';
        return 'info';
      },
      autoLogging: {
        ignore: (req: IncomingMessage) => QUIET_PATHS.some((p) => req.url?.startsWith(p)),
      },
      transport: pretty
        ? { target: 'pino-pretty', options: { singleLine: true, colorize: true } }
        : undefined,
    },
  };
}
