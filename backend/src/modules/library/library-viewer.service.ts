import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types.js';
import {
  COMPLETED_RATIO,
  CONTINUE_LIMIT,
  MAX_BOOKMARKS,
  MAX_BOOKMARKS_LISTED,
  PREMIUM_PLANS,
} from './constants.js';
import type { BookmarkBody, ProgressBody } from './dto/schemas.js';
import {
  ENTITLEMENT_SERVICE,
  NoopEntitlementService,
  type EntitlementService,
} from './entitlement.js';
import {
  bookmarkLimit,
  bookmarkNotFound,
  libraryNotConfigured,
  premiumRequired,
  streamNotAvailable,
  videoNotFound,
} from './errors.js';
import { LIBRARY_CONFIG, type LibraryConfig } from './library-config.js';
import { unauthenticated } from './optional-user.js';
import { LIBRARY_REPOSITORY, type LibraryRepository } from './repositories/library.repository.js';
import type { VideoView } from './repositories/records.js';
import {
  R2StreamProvider,
  STREAM_PROVIDERS,
  type StreamGrant,
  type StreamProvider,
} from './stream/stream-provider.js';
import { toBookmarkView, toCard, toProgressView } from './view.js';

export const LIBRARY_CLOCK = Symbol('LIBRARY_CLOCK');
export type LibraryClock = () => Date;

/**
 * Everything a viewer does with a published video: authorisation of playback (decision 9), progress / resume,
 * bookmarks (decision 14) and the "continue watching" lists. All of it is keyed by the caller's own user id (owner
 * only: there is no way to name another user's rows). Premium videos need the entitlement to STORE progress or
 * bookmarks and to play, so none of it can be used to probe.
 */
@Injectable()
export class LibraryViewerService {
  private readonly logger = new Logger(LibraryViewerService.name);
  private readonly entitlement: EntitlementService;
  /** Tried in order; the first whose `canServe` is true plays the video (Cloudflare Stream first, then R2). */
  private readonly providers: StreamProvider[];

  constructor(
    @Inject(LIBRARY_REPOSITORY) private readonly repo: LibraryRepository,
    @Inject(LIBRARY_CONFIG) private readonly cfg: LibraryConfig,
    @Optional() @Inject(ENTITLEMENT_SERVICE) entitlement?: EntitlementService,
    @Optional() @Inject(LIBRARY_CLOCK) private readonly clock: LibraryClock = () => new Date(),
    @Optional() @Inject(STREAM_PROVIDERS) providers?: StreamProvider[],
  ) {
    this.providers = providers ?? [new R2StreamProvider(cfg)];
    if (!entitlement) {
      this.logger.warn(
        'No ENTITLEMENT_SERVICE provided (slice 8c not wired): premium videos answer 402 PREMIUM_REQUIRED for everyone',
      );
    }
    this.entitlement = entitlement ?? new NoopEntitlementService();
  }

  private async published(slug: string): Promise<VideoView> {
    const v = await this.repo.findPublishedBySlug(slug);
    if (!v) throw videoNotFound();
    return v;
  }

  /** Free: anyone. Premium: the entitlement. */
  private async requireAccess(v: VideoView, user: AuthUser): Promise<void> {
    if (v.access === 'free') return;
    if (!(await this.entitlement.hasPremium(user.id))) throw premiumRequired(PREMIUM_PLANS);
  }

  // ------------------------------------------------------------------ playback
  /** The provider that serves this video. Throws 503 LIBRARY_NOT_CONFIGURED when none is configured for it. */
  private pick(v: VideoView): StreamProvider {
    const provider = this.providers.find((p) => p.canServe(v));
    if (!provider) throw libraryNotConfigured();
    return provider;
  }

  private grant(v: VideoView): StreamGrant {
    return this.pick(v).grant({ video: v, nowMs: this.clock().getTime() });
  }

  async playback(slug: string, user: AuthUser | null) {
    const v = await this.published(slug);
    this.pick(v);
    if (v.access === 'premium' && !user) throw unauthenticated();
    if (user) await this.requireAccess(v, user);
    const grant = this.grant(v);
    const progress = user ? await this.repo.getProgress(user.id, v.id) : null;
    const startPositionMs = progress && !progress.completed ? progress.positionMs : 0;
    return {
      hlsUrl: grant.hlsUrl,
      expiresAt: grant.expiresAt ? grant.expiresAt.toISOString() : null,
      access: v.access,
      startPositionMs,
      provider: grant.provider,
      stream: grant.token ? { token: grant.token } : null,
    };
  }

  /**
   * A fresh Stream token for a premium video served from Cloudflare Stream (the player calls this before the current
   * one expires). Same checks as `playback`, per user, every time: 401 / 402 / 404, and 404 STREAM_NOT_AVAILABLE when
   * the video is not served from Stream.
   */
  async streamToken(slug: string, user: AuthUser) {
    const v = await this.published(slug);
    await this.requireAccess(v, user);
    const grant = this.providers.find((p) => p.id === 'cloudflare-stream' && p.canServe(v))
      ? this.grant(v)
      : null;
    if (!grant || !grant.token || !grant.expiresAt) throw streamNotAvailable();
    return {
      provider: grant.provider,
      token: grant.token,
      hlsUrl: grant.hlsUrl,
      expiresAt: grant.expiresAt.toISOString(),
    };
  }

  // ------------------------------------------------------------------ progress
  async getProgress(user: AuthUser, slug: string) {
    const v = await this.published(slug);
    return toProgressView(await this.repo.getProgress(user.id, v.id));
  }

  async putProgress(user: AuthUser, slug: string, body: ProgressBody) {
    const v = await this.published(slug);
    await this.requireAccess(v, user);
    // The server's duration is the truth: a client cannot claim a shorter video to mark it completed, or a longer one.
    const serverMs = (v.durationSeconds ?? 0) * 1000;
    const durationMs = serverMs > 0 ? serverMs : Math.max(body.durationMs, body.positionMs);
    const positionMs = Math.min(body.positionMs, durationMs);
    const completed = durationMs > 0 && positionMs >= durationMs * COMPLETED_RATIO;
    const saved = await this.repo.upsertProgress({
      userId: user.id,
      videoId: v.id,
      positionMs,
      durationMs,
      completed,
      now: this.clock(),
    });
    return toProgressView(saved);
  }

  async continueWatching(user: AuthUser) {
    const rows = await this.repo.listContinue(user.id, CONTINUE_LIMIT);
    return { items: rows.map((r) => toCard(r.video, this.cfg, r.progress)) };
  }

  // ------------------------------------------------------------------ bookmarks
  async listBookmarks(user: AuthUser, slug: string) {
    const v = await this.published(slug);
    const rows = await this.repo.listBookmarks(user.id, v.id);
    return { items: rows.map(toBookmarkView) };
  }

  async addBookmark(user: AuthUser, slug: string, body: BookmarkBody) {
    const v = await this.published(slug);
    await this.requireAccess(v, user);
    const serverMs = (v.durationSeconds ?? 0) * 1000;
    const r = await this.repo.addBookmark({
      userId: user.id,
      videoId: v.id,
      positionMs: serverMs > 0 ? Math.min(body.positionMs, serverMs) : body.positionMs,
      label: body.label,
      max: MAX_BOOKMARKS,
    });
    if (!r.ok) throw bookmarkLimit(MAX_BOOKMARKS);
    return toBookmarkView(r.value);
  }

  async deleteBookmark(user: AuthUser, slug: string, bookmarkId: string): Promise<void> {
    const v = await this.published(slug);
    const ok = await this.repo.deleteBookmark(user.id, v.id, bookmarkId);
    // Somebody else's bookmark is indistinguishable from a missing one.
    if (!ok) throw bookmarkNotFound();
  }

  async myBookmarks(user: AuthUser) {
    const rows = await this.repo.listUserBookmarks(user.id, MAX_BOOKMARKS_LISTED);
    return {
      items: rows.map((r) => ({
        video: toCard(r.video, this.cfg),
        bookmark: toBookmarkView(r.bookmark),
      })),
    };
  }
}
