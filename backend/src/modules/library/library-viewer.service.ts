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
  videoNotFound,
} from './errors.js';
import {
  canPlay,
  freeHlsUrl,
  signedHlsUrl,
  LIBRARY_CONFIG,
  type LibraryConfig,
} from './library-config.js';
import { unauthenticated } from './optional-user.js';
import { LIBRARY_REPOSITORY, type LibraryRepository } from './repositories/library.repository.js';
import type { VideoView } from './repositories/records.js';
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

  constructor(
    @Inject(LIBRARY_REPOSITORY) private readonly repo: LibraryRepository,
    @Inject(LIBRARY_CONFIG) private readonly cfg: LibraryConfig,
    @Optional() @Inject(ENTITLEMENT_SERVICE) entitlement?: EntitlementService,
    @Optional() @Inject(LIBRARY_CLOCK) private readonly clock: LibraryClock = () => new Date(),
  ) {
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
  async playback(slug: string, user: AuthUser | null) {
    const v = await this.published(slug);
    if (!canPlay(this.cfg)) throw libraryNotConfigured();
    if (v.access === 'premium' && !user) throw unauthenticated();
    if (user) await this.requireAccess(v, user);
    const progress = user ? await this.repo.getProgress(user.id, v.id) : null;
    const startPositionMs = progress && !progress.completed ? progress.positionMs : 0;
    if (v.access === 'free') {
      return {
        hlsUrl: freeHlsUrl(this.cfg, v.id),
        expiresAt: null,
        access: v.access,
        startPositionMs,
      };
    }
    const signed = signedHlsUrl(this.cfg, v.id, this.clock().getTime());
    return {
      hlsUrl: signed.url,
      expiresAt: signed.expiresAt.toISOString(),
      access: v.access,
      startPositionMs,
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
