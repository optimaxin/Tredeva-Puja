import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

/** Where the raw-body parser is mounted (under the global /api/v1 prefix). */
export const LIVEKIT_WEBHOOK_PATH = '/api/v1/webhooks/livekit';

const eq = (a: Buffer, b: Buffer): boolean => a.length === b.length && timingSafeEqual(a, b);

const decodeJson = (part: string): Record<string, unknown> | null => {
  try {
    const v: unknown = JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
    return typeof v === 'object' && v !== null && !Array.isArray(v)
      ? (v as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
};

/**
 * Verifies a LiveKit webhook the way LiveKit's own `WebhookReceiver` does (server-sdk-js source, checked 2026-11-29): the
 * `Authorization` header carries a JWT signed (HS256) with the webhook API key's secret; its `sha256` claim is the STANDARD
 * base64 (not base64url, not hex) of the SHA-256 of the RAW request body; the body is hashed before it is parsed. We also
 * require `iss` to be the configured key, and `exp` / `nbf` to hold with a small clock tolerance.
 * UNVERIFIED: the exact header spelling LiveKit sends (the SDK passes the header value straight to the verifier, so a raw
 * token; we also accept a `Bearer ` prefix), and that LiveKit sets `iss` to the signing API key (the SDK verifies the
 * signature with the key's secret and checks `iss` through its TokenVerifier).
 */
export function verifyLiveKitWebhook(
  rawBody: Buffer,
  authHeader: string | undefined,
  key: string,
  secret: string,
  now: Date,
  toleranceSeconds = 60,
): boolean {
  if (!authHeader) return false;
  const token = authHeader.replace(/^Bearer\s+/i, '').trim();
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  const [h, p, s] = parts as [string, string, string];
  const header = decodeJson(h);
  if (!header || header['alg'] !== 'HS256') return false;
  const expected = createHmac('sha256', secret).update(`${h}.${p}`).digest();
  if (!eq(Buffer.from(s, 'base64url'), expected)) return false;
  const claims = decodeJson(p);
  if (!claims || claims['iss'] !== key) return false;
  const t = Math.floor(now.getTime() / 1000);
  const exp = claims['exp'];
  const nbf = claims['nbf'];
  if (typeof exp === 'number' && t > exp + toleranceSeconds) return false;
  if (typeof nbf === 'number' && t < nbf - toleranceSeconds) return false;
  const claimed = claims['sha256'];
  if (typeof claimed !== 'string') return false;
  const actual = createHash('sha256').update(rawBody).digest('base64');
  return eq(Buffer.from(claimed), Buffer.from(actual));
}

export type EgressOutcome = 'complete' | 'failed' | 'other';

export interface LiveKitEgress {
  egressId: string;
  roomName: string | null;
  outcome: EgressOutcome;
  /** Whole seconds, from the first file result. */
  durationSeconds: number | null;
  filename: string | null;
  error: string | null;
}

export interface LiveKitEvent {
  id: string;
  event: string;
  roomName: string | null;
  participantIdentity: string | null;
  egress: LiveKitEgress | null;
}

const str = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 ? v : null);
const obj = (v: unknown): Record<string, unknown> | null =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
/** protobuf JSON writes int64 as a string; accept both. */
const num = (v: unknown): number | null => {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
};
const pick = (o: Record<string, unknown>, camel: string, snake: string): unknown =>
  o[camel] ?? o[snake];

/** `EGRESS_COMPLETE` (or its number 3) is success; FAILED 4, ABORTED 5, LIMIT_REACHED 6 are failures (LiveKit egress docs). */
function egressOutcome(status: unknown): EgressOutcome {
  const n = num(status);
  if (n === 3 || status === 'EGRESS_COMPLETE') return 'complete';
  if (n === 4 || n === 5 || n === 6) return 'failed';
  if (
    status === 'EGRESS_FAILED' ||
    status === 'EGRESS_ABORTED' ||
    status === 'EGRESS_LIMIT_REACHED'
  ) {
    return 'failed';
  }
  return 'other';
}

function parseEgress(raw: unknown): LiveKitEgress | null {
  const info = obj(raw);
  if (!info) return null;
  const egressId = str(pick(info, 'egressId', 'egress_id'));
  if (!egressId) return null;
  const files = pick(info, 'fileResults', 'file_results');
  const first = Array.isArray(files) ? obj(files[0]) : null;
  // FileInfo.duration is nanoseconds (egress docs); the first file result is the recording.
  const ns = first ? num(first['duration']) : null;
  return {
    egressId,
    roomName: str(pick(info, 'roomName', 'room_name')),
    outcome: egressOutcome(info['status']),
    durationSeconds: ns === null ? null : Math.max(0, Math.floor(ns / 1e9)),
    filename: first ? str(first['filename']) : null,
    error: str(info['error']),
  };
}

/** The fields we use of a webhook body (shape per LiveKit's webhook docs: id, event, createdAt, room, participant, egressInfo). */
export function parseLiveKitEvent(rawBody: Buffer): LiveKitEvent | null {
  let v: unknown;
  try {
    v = JSON.parse(rawBody.toString('utf8'));
  } catch {
    return null;
  }
  const o = obj(v);
  const id = o ? str(o['id']) : null;
  const event = o ? str(o['event']) : null;
  if (!o || !id || !event || id.length > 150) return null;
  const room = obj(o['room']);
  const participant = obj(o['participant']);
  const egress = parseEgress(pick(o, 'egressInfo', 'egress_info'));
  return {
    id,
    event,
    roomName: (room ? str(room['name']) : null) ?? egress?.roomName ?? null,
    participantIdentity: participant ? str(participant['identity']) : null,
    egress,
  };
}
