// Shared config + thresholds for the Phase 10 load tests. All values come from env (-e NAME=value).
// UNVERIFIED until run against staging with prod-sized data (see ../README.md).
import { SharedArray } from 'k6/data';

export const BASE_URL = (__ENV.BASE_URL || 'http://localhost:4000').replace(/\/$/, '');
export const API = `${BASE_URL}/api/v1`;

// Pass criteria from docs/EXECUTION_PLAN.md Phase 10: p95 < 300 ms, errors < 0.5%.
export const baseThresholds = {
  http_req_failed: ['rate<0.005'],
  http_req_duration: ['p(95)<300'],
  checks: ['rate>0.995'],
};

// Firebase ID tokens (1h lifetime) for pre-created staging users: JSON array of strings.
// See load/README.md (Test users and tokens); never commit the file.
export function loadTokens(path) {
  return new SharedArray('tokens', () => JSON.parse(open(path)));
}

export function authHeaders(token, extra) {
  return { headers: Object.assign({ Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, extra || {}) };
}

export function uuidv4() {
  const h = '0123456789abcdef';
  let s = '';
  for (let i = 0; i < 36; i++) {
    if (i === 8 || i === 13 || i === 18 || i === 23) s += '-';
    else if (i === 14) s += '4';
    else if (i === 19) s += h[8 + Math.floor(Math.random() * 4)];
    else s += h[Math.floor(Math.random() * 16)];
  }
  return s;
}
