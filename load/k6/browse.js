// Anonymous catalog browsing: 3,000 VUs for 15 minutes (ramp 2m up, 11m hold, 2m down).
//   k6 run -e BASE_URL=https://api-staging.example.com load/k6/browse.js
// Override size for a smoke run: -e VUS=50 -e HOLD=1m
import http from 'k6/http';
import { check, sleep, group } from 'k6';
import { API, baseThresholds } from './lib.js';

const VUS = Number(__ENV.VUS || 3000);
const HOLD = __ENV.HOLD || '11m';

export const options = {
  scenarios: {
    browse: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: __ENV.RAMP_UP || '2m', target: VUS },
        { duration: HOLD, target: VUS },
        { duration: __ENV.RAMP_DOWN || '2m', target: 0 },
      ],
      gracefulRampDown: '30s',
    },
  },
  thresholds: baseThresholds,
};

export function setup() {
  // Real slugs from the staging catalog, so detail pages hit real rows.
  const res = http.get(`${API}/pujas/slugs`);
  let slugs = [];
  try {
    const body = res.json();
    const arr = Array.isArray(body) ? body : body.data || body.items || [];
    slugs = arr.map((x) => (typeof x === 'string' ? x : x.slug)).filter(Boolean);
  } catch (_) { /* fall through */ }
  if (slugs.length === 0) throw new Error('no puja slugs returned: seed the staging catalog first');
  return { slugs };
}

export default function (data) {
  const slug = data.slugs[Math.floor(Math.random() * data.slugs.length)];
  group('home', () => {
    const r = http.batch([
      ['GET', `${API}/catalog/categories`],
      ['GET', `${API}/catalog/deities`],
      ['GET', `${API}/catalog/festivals`],
      ['GET', `${API}/pujas?limit=20`],
    ]);
    check(r[0], { 'categories 200': (x) => x.status === 200 });
    check(r[3], { 'pujas 200': (x) => x.status === 200 });
  });
  sleep(1 + Math.random() * 3);
  group('detail', () => {
    check(http.get(`${API}/pujas/${slug}`), { 'puja detail 200': (x) => x.status === 200 });
  });
  sleep(1 + Math.random() * 3);
  group('search', () => {
    const r = http.get(`${API}/pujas/search?q=${encodeURIComponent('ganesh')}`);
    check(r, { 'search 200': (x) => x.status === 200 });
  });
  sleep(2 + Math.random() * 5);
}
