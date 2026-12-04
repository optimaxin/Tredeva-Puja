import type { LibraryConfig } from '../library-config.js';
import { canPlay, freeHlsUrl, signedHlsUrl } from '../library-config.js';
import type { VideoView } from '../repositories/records.js';

export const STREAM_PROVIDERS = Symbol('STREAM_PROVIDERS');

export type StreamProviderId = 'r2' | 'cloudflare-stream';

export interface StreamGrantRequest {
  video: Pick<VideoView, 'id' | 'access' | 'streamUid'>;
  nowMs: number;
}

/** What a viewer is handed to start playing. `token` is set only by providers whose URL embeds a separate token. */
export interface StreamGrant {
  provider: StreamProviderId;
  hlsUrl: string;
  /** null = the URL does not expire (a free video's public master playlist). */
  expiresAt: Date | null;
  token: string | null;
}

/**
 * Playback behind one port. The caller (LibraryViewerService) has ALREADY checked the video is published and the
 * viewer is entitled; a provider only turns "this viewer may play this video" into a URL. Providers are tried in
 * order and the first whose `canServe` is true wins.
 */
export interface StreamProvider {
  readonly id: StreamProviderId;
  canServe(video: Pick<VideoView, 'access' | 'streamUid'>): boolean;
  grant(req: StreamGrantRequest): StreamGrant;
}

/** The original path: free videos are public master playlists, premium ones carry a Worker path token (decision 9). */
export class R2StreamProvider implements StreamProvider {
  readonly id = 'r2' as const;
  constructor(private readonly cfg: LibraryConfig) {}

  canServe(): boolean {
    return canPlay(this.cfg);
  }

  grant({ video, nowMs }: StreamGrantRequest): StreamGrant {
    if (video.access === 'free') {
      return { provider: 'r2', hlsUrl: freeHlsUrl(this.cfg, video.id), expiresAt: null, token: null };
    }
    const signed = signedHlsUrl(this.cfg, video.id, nowMs);
    return { provider: 'r2', hlsUrl: signed.url, expiresAt: signed.expiresAt, token: null };
  }
}
