// 500 concurrent Socket.IO connections, held open. Speaks the Engine.IO v4 / Socket.IO v4 wire protocol directly
// over WebSocket (k6 has no socket.io client): EIO=4 open packet, `40{"token":...}` connect with auth, ping/pong,
// then `booking.join` for a booking the user owns.
//   k6 run -e BASE_URL=https://api-staging... -e TOKENS_FILE=./tokens.json -e BOOKING_IDS_FILE=./booking-ids.json load/k6/tracking-sockets.js
// BOOKING_IDS_FILE: JSON array aligned with tokens (the booking each user owns). Optional: without it the test
// only measures connect + auth + hold.
import ws from 'k6/ws';
import { check } from 'k6';
import { Counter, Rate, Trend } from 'k6/metrics';
import { BASE_URL, loadTokens } from './lib.js';

const tokens = loadTokens(__ENV.TOKENS_FILE || './tokens.json');
const bookingIds = __ENV.BOOKING_IDS_FILE ? loadTokens(__ENV.BOOKING_IDS_FILE) : null;
const HOLD_MS = Number(__ENV.HOLD_SECONDS || 300) * 1000;
const connectOk = new Rate('socket_connect_ok');
const connectTime = new Trend('socket_connect_ms', true);
const events = new Counter('socket_events_received');

export const options = {
  scenarios: {
    sockets: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: __ENV.RAMP_UP || '1m', target: Number(__ENV.VUS || 500) },
        { duration: __ENV.HOLD || '6m', target: Number(__ENV.VUS || 500) },
        { duration: '30s', target: 0 },
      ],
      gracefulRampDown: '30s',
    },
  },
  thresholds: {
    socket_connect_ok: ['rate>0.995'],
    socket_connect_ms: ['p(95)<1000'],
  },
};

export default function () {
  const idx = (__VU - 1) % tokens.length;
  const url = `${BASE_URL.replace(/^http/, 'ws')}/socket.io/?EIO=4&transport=websocket`;
  const started = Date.now();
  let connected = false;

  const res = ws.connect(url, { headers: { Origin: __ENV.ORIGIN || '' } }, (socket) => {
    socket.on('message', (msg) => {
      if (msg === '2') return socket.send('3'); // engine ping -> pong
      if (msg.startsWith('0')) return socket.send(`40${JSON.stringify({ token: tokens[idx] })}`); // engine open -> socket.io connect
      if (msg.startsWith('40')) {
        connected = true;
        connectOk.add(true);
        connectTime.add(Date.now() - started);
        if (bookingIds) socket.send(`42["booking.join",${JSON.stringify({ bookingId: bookingIds[idx] })}]`);
        return;
      }
      if (msg.startsWith('44')) { // connect_error
        connectOk.add(false);
        socket.close();
        return;
      }
      if (msg.startsWith('42')) events.add(1);
    });
    socket.setTimeout(() => { if (!connected) { connectOk.add(false); } socket.close(); }, HOLD_MS);
    socket.on('error', () => { if (!connected) connectOk.add(false); });
  });
  check(res, { 'ws upgraded (101)': (r) => r && r.status === 101 });
}
