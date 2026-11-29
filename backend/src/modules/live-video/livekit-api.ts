import { Logger } from '@nestjs/common';
import type { Env } from '../../config/env.schema.js';
import { signLiveKitServerToken } from '../calls/livekit-token.js';

/** Injection token for the LiveKit server API (RoomService + Egress over Twirp HTTP). */
export const LIVEKIT_SERVER_API = Symbol('LIVEKIT_SERVER_API');

export interface CreateRoomInput {
  name: string;
  emptyTimeoutSeconds: number;
  departureTimeoutSeconds: number;
  metadata: string;
}

/** Where the Egress service writes the file: an S3-compatible bucket (Cloudflare R2). The bucket is PRIVATE. */
export interface RecordingTarget {
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
  /** `https://<account id>.r2.cloudflarestorage.com` */
  endpoint: string;
  region: string;
}

export interface StartRecordingInput {
  roomName: string;
  /** The object key inside the bucket (the Egress `filepath`). */
  key: string;
  target: RecordingTarget;
}

/** The LiveKit server API behind an interface: the real one speaks Twirp over HTTP, tests use `FakeLiveKitServerApi`. */
export interface LiveKitServerApi {
  isConfigured(): boolean;
  /** Creates the room (idempotent: an existing room is fine). */
  createRoom(input: CreateRoomInput): Promise<void>;
  /** Starts a room composite recording to the S3 target and returns the egress id. */
  startRoomRecording(input: StartRecordingInput): Promise<{ egressId: string }>;
  stopEgress(egressId: string): Promise<void>;
}

export class LiveKitApiError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
    readonly code: string | null,
  ) {
    super(message);
    this.name = 'LiveKitApiError';
  }
}

export class LiveKitNotConfiguredError extends Error {
  constructor() {
    super('LiveKit is not configured');
    this.name = 'LiveKitNotConfiguredError';
  }
}

/** Used when LIVEKIT_URL / KEY / SECRET are not all set: every call fails loudly, `isConfigured()` is false. */
export class UnconfiguredLiveKitApi implements LiveKitServerApi {
  isConfigured(): boolean {
    return false;
  }
  createRoom(): Promise<void> {
    return Promise.reject(new LiveKitNotConfiguredError());
  }
  startRoomRecording(): Promise<{ egressId: string }> {
    return Promise.reject(new LiveKitNotConfiguredError());
  }
  stopEgress(): Promise<void> {
    return Promise.reject(new LiveKitNotConfiguredError());
  }
}

/** `wss://x` -> `https://x` (the Twirp API is plain HTTP(S) on the same host the client connects to). */
export const toHttpUrl = (url: string): string => url.replace(/^ws/, 'http').replace(/\/+$/, '');

type FetchLike = typeof fetch;

/**
 * LiveKit's Twirp HTTP API, hand-written (no SDK, like the token signer). Verified against LiveKit's docs on 2026-11-29:
 * - URL `POST <host>/twirp/livekit.<Service>/<Method>`, `Content-Type: application/json`, `Authorization: Bearer <jwt>`;
 *   RoomService.CreateRoom needs the `roomCreate` grant, the Egress service the `roomRecord` grant (docs.livekit.io
 *   reference/other/roomservice-api and home/egress/api; the server-sdk-js TwirpRPC / EgressClient sources).
 * - CreateRoom body fields `name`, `empty_timeout`, `departure_timeout` (seconds), `metadata`; the server accepts snake_case
 *   or camelCase keys (docs).
 * - StartRoomCompositeEgress fields `room_name`, `layout` (`speaker | grid | single-speaker`), `audio_only`, `file_outputs[]`
 *   with `filepath` and `s3 { access_key, secret, region, endpoint, bucket, force_path_style }`; StopEgress `{ egress_id }`.
 *   Cloudflare R2 is listed by LiveKit as a supported S3-compatible target (endpoint + force_path_style = true).
 * UNVERIFIED: (1) the docs mark StartRoomCompositeEgress as deprecated in favour of StartEgress with a TemplateSource (same
 *   outputs, different request shape); it still works today but will need migrating. (2) What `region` value Egress wants for
 *   R2 when `endpoint` is set: the docs say region is only required without an endpoint, we send `auto` (R2's own value).
 *   (3) Whether CreateRoom on an existing room returns it or a Twirp `already_exists` error: both are treated as success.
 *   (4) The egress file path cannot contain the egress id (the documented templates are only {room_name}, {room_id},
 *   {time}), so the key uses our own recording id (see `recordingKey`), a deviation from the contract's `<egressId>.mp4`.
 *   (5) Whether the Egress service itself is deployed (self-hosted LiveKit needs a separate egress process).
 */
export class HttpLiveKitServerApi implements LiveKitServerApi {
  private readonly logger = new Logger('LiveKitApi');
  private readonly base: string;

  constructor(
    url: string,
    private readonly apiKey: string,
    private readonly apiSecret: string,
    private readonly fetchImpl: FetchLike = fetch,
    private readonly now: () => Date = () => new Date(),
    private readonly timeoutMs = 10_000,
  ) {
    this.base = toHttpUrl(url);
  }

  isConfigured(): boolean {
    return true;
  }

  private async call(
    service: 'RoomService' | 'Egress',
    method: string,
    grant: 'roomCreate' | 'roomRecord',
    body: object,
  ): Promise<Record<string, unknown>> {
    const token = signLiveKitServerToken({
      apiKey: this.apiKey,
      apiSecret: this.apiSecret,
      grant,
      ttlSeconds: 60,
      now: this.now(),
    });
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.base}/twirp/livekit.${service}/${method}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (err) {
      // Never log the request body: it carries the storage credentials.
      this.logger.error(`LiveKit ${service}.${method} unreachable: ${(err as Error).message}`);
      throw new LiveKitApiError(`LiveKit ${service}.${method} unreachable`, null, null);
    }
    let json: Record<string, unknown> = {};
    try {
      json = (await res.json()) as Record<string, unknown>;
    } catch {
      /* an empty or non-JSON body */
    }
    if (!res.ok) {
      const code = typeof json['code'] === 'string' ? json['code'] : null;
      this.logger.warn(`LiveKit ${service}.${method} answered ${res.status} ${code ?? ''}`);
      throw new LiveKitApiError(
        `LiveKit ${service}.${method} failed (${res.status})`,
        res.status,
        code,
      );
    }
    return json;
  }

  async createRoom(input: CreateRoomInput): Promise<void> {
    try {
      await this.call('RoomService', 'CreateRoom', 'roomCreate', {
        name: input.name,
        empty_timeout: input.emptyTimeoutSeconds,
        departure_timeout: input.departureTimeoutSeconds,
        metadata: input.metadata,
      });
    } catch (err) {
      if (err instanceof LiveKitApiError && (err.code === 'already_exists' || err.status === 409))
        return;
      throw err;
    }
  }

  async startRoomRecording(input: StartRecordingInput): Promise<{ egressId: string }> {
    const json = await this.call('Egress', 'StartRoomCompositeEgress', 'roomRecord', {
      room_name: input.roomName,
      layout: 'speaker',
      audio_only: false,
      file_outputs: [
        {
          filepath: input.key,
          s3: {
            access_key: input.target.accessKeyId,
            secret: input.target.secretAccessKey,
            region: input.target.region,
            endpoint: input.target.endpoint,
            bucket: input.target.bucket,
            force_path_style: true,
          },
        },
      ],
    });
    const id = json['egressId'] ?? json['egress_id'];
    if (typeof id !== 'string' || id.length === 0) {
      throw new LiveKitApiError('LiveKit egress answer carried no egress id', null, null);
    }
    return { egressId: id };
  }

  async stopEgress(egressId: string): Promise<void> {
    await this.call('Egress', 'StopEgress', 'roomRecord', { egress_id: egressId });
  }
}

export function createLiveKitServerApi(env: Env): LiveKitServerApi {
  if (env.LIVEKIT_URL && env.LIVEKIT_API_KEY && env.LIVEKIT_API_SECRET) {
    return new HttpLiveKitServerApi(env.LIVEKIT_URL, env.LIVEKIT_API_KEY, env.LIVEKIT_API_SECRET);
  }
  return new UnconfiguredLiveKitApi();
}
