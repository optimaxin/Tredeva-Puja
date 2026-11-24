import * as Sentry from '@sentry/node';
import type { Env } from '../../config/env.schema.js';

/** Initialises Sentry. Returns false (and does nothing) when SENTRY_DSN is not set. */
export function initSentry(env: Env, release: string): boolean {
  if (!env.SENTRY_DSN) return false;
  Sentry.init({
    dsn: env.SENTRY_DSN,
    environment: env.APP_ENV,
    release,
    tracesSampleRate: env.SENTRY_TRACES_SAMPLE_RATE,
    beforeSend(event) {
      const headers = event.request?.headers;
      if (headers) {
        delete headers['authorization'];
        delete headers['cookie'];
        delete headers['x-hiring-token'];
      }
      if (event.request) {
        // Request bodies can hold PAN/Aadhaar numbers and temporary passwords: never send them.
        delete event.request.data;
        delete event.request.cookies;
        // Query strings can hold the hiring status token.
        delete event.request.query_string;
        if (event.request.url) event.request.url = event.request.url.split('?')[0];
      }
      return event;
    },
  });
  return true;
}
