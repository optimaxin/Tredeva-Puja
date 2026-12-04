// 300 concurrent bookings: quote -> create (Idempotency-Key) -> read back. Does NOT call payment capture
// (use Razorpay test mode separately); it measures the booking write path and slot contention.
//   k6 run -e BASE_URL=... -e TOKENS_FILE=./tokens.json -e PUJA_TYPE_ID=<uuid> -e ADDRESS_ID=<uuid> load/k6/booking.js
// Each VU needs its own staging user (phone-verified); TOKENS_FILE holds >= 300 Firebase ID tokens.
// ADDRESSES_FILE (optional) is a JSON array of address ids aligned with tokens; otherwise ADDRESS_ID is shared
// (only valid if your seed lets all test users book against it; normally ids are owner-scoped -> use the file).
// 409 SLOT_UNAVAILABLE is an expected business answer and is not counted as an error.
import http from 'k6/http';
import { check, sleep } from 'k6';
import { Counter } from 'k6/metrics';
import { API, authHeaders, baseThresholds, loadTokens, uuidv4 } from './lib.js';

const tokens = loadTokens(__ENV.TOKENS_FILE || './tokens.json');
const addresses = __ENV.ADDRESSES_FILE ? loadTokens(__ENV.ADDRESSES_FILE) : null;
const MODE = __ENV.MODE || 'offline';
const created = new Counter('bookings_created');
const slotTaken = new Counter('bookings_slot_taken');

http.setResponseCallback(http.expectedStatuses({ min: 200, max: 299 }, 409));

export const options = {
  scenarios: {
    bookings: {
      executor: 'per-vu-iterations',
      vus: Number(__ENV.VUS || 300),
      iterations: Number(__ENV.ITERATIONS || 3),
      maxDuration: __ENV.MAX_DURATION || '10m',
    },
  },
  thresholds: Object.assign({}, baseThresholds, {
    'http_req_duration{name:create_booking}': ['p(95)<300'],
  }),
};

function scheduledFor(offsetDays) {
  const d = new Date(Date.now() + offsetDays * 86400000);
  d.setUTCHours(5, 0, 0, 0); // 10:30 IST
  return d.toISOString();
}

export default function () {
  const idx = (__VU - 1) % tokens.length;
  const params = authHeaders(tokens[idx]);
  const body = {
    pujaTypeId: __ENV.PUJA_TYPE_ID,
    mode: MODE,
    scheduledFor: scheduledFor(3 + (__ITER % 5)),
    tier: 'standard',
  };
  const addr = addresses ? addresses[idx] : __ENV.ADDRESS_ID;
  if (MODE === 'offline') body.addressId = addr;

  const q = http.post(`${API}/bookings/quote`, JSON.stringify(body), Object.assign({ tags: { name: 'quote' } }, params));
  check(q, { 'quote 200': (r) => r.status === 200 });

  const create = http.post(
    `${API}/bookings`,
    JSON.stringify(Object.assign({ language: 'hi' }, body)),
    Object.assign({}, params, {
      headers: Object.assign({}, params.headers, { 'Idempotency-Key': uuidv4() }),
      tags: { name: 'create_booking' },
    }),
  );
  const ok = check(create, { 'create 201 or 409': (r) => r.status === 201 || r.status === 409 });
  if (ok && create.status === 201) {
    created.add(1);
    const id = create.json('id') || (create.json('data') || {}).id;
    if (id) check(http.get(`${API}/bookings/${id}`, Object.assign({ tags: { name: 'get_booking' } }, params)), { 'read 200': (r) => r.status === 200 });
  } else if (create.status === 409) {
    slotTaken.add(1);
  }
  sleep(1 + Math.random());
}
