import { createHmac } from 'node:crypto';

export interface LiveKitTokenInput {
  apiKey: string;
  apiSecret: string;
  /** The participant identity: the application user id. */
  identity: string;
  room: string;
  ttlSeconds: number;
  now: Date;
  /**
   * Sources the participant may publish. Default `['microphone']` (the Phase 6 audio call). Live video (Phase 8a) passes
   * `['microphone', 'camera']`, or `['microphone']` for the audio-only fallback.
   */
  publishSources?: readonly LiveKitSource[];
}

export type LiveKitSource = 'microphone' | 'camera';

const b64url = (v: object): string => Buffer.from(JSON.stringify(v)).toString('base64url');

/**
 * A LiveKit access token, hand-signed (HS256) so the server needs no SDK. Grants: join THIS room only, publish
 * microphone audio and subscribe; no video, no data publishing, no room admin. `nbf` is the issue time, `exp` the TTL.
 */
export function signLiveKitToken(i: LiveKitTokenInput): string {
  const iat = Math.floor(i.now.getTime() / 1000);
  const payload = {
    iss: i.apiKey,
    sub: i.identity,
    iat,
    nbf: iat,
    exp: iat + i.ttlSeconds,
    video: {
      room: i.room,
      roomJoin: true,
      canPublish: true,
      canSubscribe: true,
      canPublishData: false,
      canPublishSources: [...(i.publishSources ?? ['microphone'])],
      roomAdmin: false,
      roomCreate: false,
      roomList: false,
      roomRecord: false,
      hidden: false,
    },
  };
  const unsigned = `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url(payload)}`;
  return `${unsigned}.${createHmac('sha256', i.apiSecret).update(unsigned).digest('base64url')}`;
}

export interface LiveKitServerTokenInput {
  apiKey: string;
  apiSecret: string;
  /** `roomCreate` for the RoomService, `roomRecord` for the Egress service. */
  grant: 'roomCreate' | 'roomRecord';
  ttlSeconds: number;
  now: Date;
}

/**
 * A server-to-server access token for LiveKit's Twirp API (docs: `roomCreate` for RoomService.CreateRoom, `roomRecord` for
 * the Egress service). Short-lived and never sent to a client. Hand-signed (HS256) like the participant token.
 */
export function signLiveKitServerToken(i: LiveKitServerTokenInput): string {
  const iat = Math.floor(i.now.getTime() / 1000);
  const payload = {
    iss: i.apiKey,
    nbf: iat,
    iat,
    exp: iat + i.ttlSeconds,
    video: { [i.grant]: true },
  };
  const unsigned = `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url(payload)}`;
  return `${unsigned}.${createHmac('sha256', i.apiSecret).update(unsigned).digest('base64url')}`;
}

export const callRoom = (bookingId: string): string => `booking-${bookingId}`;

/** The client connects over WebSocket: map an http(s) LiveKit URL to ws(s). */
export const toWsUrl = (url: string): string => url.replace(/^http/, 'ws');
