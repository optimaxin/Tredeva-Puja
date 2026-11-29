import { HttpException, HttpStatus, Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { PII_CRYPTO, PII_FIELDS, type PiiCrypto } from '../../common/crypto/pii-crypto.js';
import { ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.schema.js';
import type { PortalMemberStatus } from '../../db/schema/temple-portal.js';
import type { AuditMeta } from '../admin/audit/audit-context.js';
import { maskEmail } from '../admin/pii-mask.js';
import type { AuthUser } from '../auth/auth.types.js';
import { ClaimsService } from '../auth/claims.service.js';
import { BOOKING_CLOCK, systemClock, type Clock } from '../bookings/clock.js';
import { emailInUse } from '../hiring/errors.js';
import {
  AccountAdminUnsupportedError,
  EmailAlreadyExistsError,
  FIREBASE_ACCOUNT_ADMIN,
  type FirebaseAccountAdmin,
} from '../hiring/firebase/firebase-account-admin.js';
import { generateTemporaryPassword } from '../hiring/temp-password.js';
import { templeNotFound } from '../temples/errors.js';
import {
  TEMPLES_REPOSITORY,
  type TemplesRepository,
} from '../temples/repositories/temples.repository.js';
import { USERS_REPOSITORY, type UsersRepository } from '../users/repositories/users.repository.js';
import type {
  IssuePortalUserBody,
  PatchPortalUserBody,
  ResetPortalPasswordBody,
} from './dto/schemas.js';
import { authNotConfigured, portalUserExists, portalUserNotFound } from './errors.js';
import {
  TEMPLE_PORTAL_REPOSITORY,
  type MemberAdminRow,
  type MemberRecord,
  type TemplePortalRepository,
} from './repositories/temple-portal.repository.js';

export interface PortalUserIssued {
  userId: string;
  loginEmail: string;
  /** Shown to the admin ONCE. Never stored, never logged, never in the audit row, never e-mailed. */
  temporaryPassword: string;
  loginUrl: string;
}

const memberAudit = (m: MemberRecord | null) =>
  m && { templeId: m.templeId, portalRole: m.portalRole, status: m.status };

/**
 * Admin-issued portal logins (decision 1): a Firebase email + password account with a generated temporary password shown to
 * the admin ONCE, a `users` row with `must_change_password`, the `temple_admin` role and a `temple_users` membership of ONE
 * temple, all committed together with the audit row. If the database transaction fails the Firebase user is deleted again.
 * "Email in use" never reveals whose it is. This mirrors `HiringAccountService` (the helper parts are duplicated on purpose:
 * extracting them would touch the hiring code and its tests for no gain).
 *
 * Secrets: the temporary password lives only in local variables here and in the one response. It is never logged, never
 * passed to an audit row, never part of an error and never sent by e-mail or notification.
 */
@Injectable()
export class TemplePortalAccountService {
  private readonly logger = new Logger(TemplePortalAccountService.name);
  private readonly clock: Clock;

  constructor(
    @Inject(TEMPLE_PORTAL_REPOSITORY) private readonly repo: TemplePortalRepository,
    @Inject(TEMPLES_REPOSITORY) private readonly temples: TemplesRepository,
    @Inject(USERS_REPOSITORY) private readonly users: UsersRepository,
    @Inject(PII_CRYPTO) private readonly crypto: PiiCrypto,
    @Inject(FIREBASE_ACCOUNT_ADMIN) private readonly firebase: FirebaseAccountAdmin,
    @Inject(ENV) private readonly env: Env,
    private readonly claims: ClaimsService,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
  }

  private async requireTemple(templeId: string): Promise<void> {
    if (!(await this.temples.findTemple(templeId))) throw templeNotFound();
  }

  private view(m: MemberAdminRow) {
    const loginEmail = ((): string | null => {
      try {
        const plain = this.crypto.decryptNullable(PII_FIELDS.userEmail, m.loginEmailEnc);
        return plain ? maskEmail(plain) : null;
      } catch {
        return null;
      }
    })();
    return {
      userId: m.userId,
      displayName: m.displayName,
      loginEmail,
      portalRole: m.portalRole,
      status: m.status,
      lastSeenAt: m.lastSeenAt ? m.lastSeenAt.toISOString() : null,
      mustChangePassword: m.mustChangePassword,
      createdAt: m.createdAt.toISOString(),
    };
  }

  async list(templeId: string) {
    await this.requireTemple(templeId);
    return (await this.repo.listMembers(templeId)).map((m) => this.view(m));
  }

  private async member(templeId: string, userId: string) {
    const m = await this.repo.findMember(templeId, userId);
    if (!m) throw portalUserNotFound();
    return m;
  }

  async issue(
    actor: AuthUser,
    templeId: string,
    body: IssuePortalUserBody,
    meta: AuditMeta,
  ): Promise<PortalUserIssued> {
    await this.requireTemple(templeId);
    const loginEmail = body.loginEmail;
    const emailHash = this.crypto.emailHash(loginEmail);
    // Someone already signs in to Trideva with this email: never reveal whose it is.
    if (await this.users.findByEmailHash(emailHash)) throw emailInUse();

    const password = body.temporaryPassword ?? generateTemporaryPassword();

    let uid: string;
    let reused = false;
    try {
      uid = (
        await this.firebase.createUser({
          email: loginEmail,
          password,
          displayName: body.displayName,
        })
      ).uid;
    } catch (err) {
      if (!(err instanceof EmailAlreadyExistsError)) throw this.translate(err);
      // A previous attempt may have created the Firebase user and then crashed before the database commit. Reuse it ONLY
      // when no Trideva user owns that uid; anything else is someone's account.
      const existing = await this.firebase.findUidByEmail(loginEmail).catch(() => null);
      if (!existing || (await this.users.findAuthUser(existing))) throw emailInUse();
      try {
        await this.firebase.setPassword(existing, password);
      } catch (e) {
        if (e instanceof AccountAdminUnsupportedError) throw emailInUse();
        throw this.translate(e);
      }
      uid = existing;
      reused = true;
    }

    let result;
    try {
      const baselineAt = this.firebase.canVerifyPasswordChange
        ? await this.firebase.getTokensValidAfter(uid)
        : null;
      result = await this.repo.createAccount({
        templeId,
        firebaseUid: uid,
        displayName: body.displayName,
        portalRole: body.portalRole,
        loginEmailEnc: this.crypto.encrypt(PII_FIELDS.userEmail, loginEmail),
        loginEmailHash: emailHash,
        passwordBaselineAt: baselineAt,
        actorUserId: actor.id,
        audit: {
          action: 'temple_portal.user.issue',
          targetType: 'temple_user',
          targetId: '', // the repository sets the new user's id
          requestId: meta.requestId,
          ip: meta.ip,
          before: null,
          // No email, no password: ids and the role only.
          after: {
            templeId,
            portalRole: body.portalRole,
            status: 'active',
            reusedFirebaseUser: reused,
          },
        },
      });
    } catch (err) {
      await this.compensate(uid, reused);
      throw err;
    }
    if (!result.ok) {
      await this.compensate(uid, reused);
      if (result.reason === 'temple_not_found') throw templeNotFound();
      if (result.reason === 'already_member') throw portalUserExists();
      throw emailInUse();
    }

    // After the commit. Claims are only a UI hint (authorization re-reads the database).
    try {
      await this.claims.mirror(uid, result.roles);
    } catch {
      this.logger.error({ templeId }, 'Could not mirror role claims after issuing a portal login');
    }
    return {
      userId: result.userId,
      loginEmail,
      temporaryPassword: password,
      loginUrl: this.loginUrl(),
    };
  }

  /** A new temporary password for an existing portal user; the next sign-in must change it (403 PASSWORD_CHANGE_REQUIRED). */
  async resetPassword(
    actor: AuthUser,
    templeId: string,
    userId: string,
    body: ResetPortalPasswordBody,
    meta: AuditMeta,
  ): Promise<{ userId: string; temporaryPassword: string; loginUrl: string }> {
    const member = await this.member(templeId, userId);
    const user = await this.users.findById(member.userId);
    if (!user) throw portalUserNotFound();

    const password = body.temporaryPassword ?? generateTemporaryPassword();
    try {
      // Firebase invalidates the user's refresh tokens when the password changes: every old session ends.
      await this.firebase.setPassword(user.firebaseUid, password);
    } catch (err) {
      if (err instanceof AccountAdminUnsupportedError) throw authNotConfigured();
      throw this.translate(err);
    }
    const baselineAt = this.firebase.canVerifyPasswordChange
      ? await this.firebase.getTokensValidAfter(user.firebaseUid)
      : null;
    const ok = await this.repo.markPasswordIssued({
      userId: user.id,
      baselineAt,
      actorUserId: actor.id,
      audit: {
        action: 'temple_portal.user.reset_password',
        targetType: 'temple_user',
        targetId: user.id,
        requestId: meta.requestId,
        ip: meta.ip,
        before: { templeId, mustChangePassword: user.mustChangePassword },
        after: { templeId, mustChangePassword: true },
      },
    });
    if (!ok) throw portalUserNotFound();
    return { userId: user.id, temporaryPassword: password, loginUrl: this.loginUrl() };
  }

  private async setStatus(
    actor: AuthUser,
    templeId: string,
    userId: string,
    status: PortalMemberStatus,
    meta: AuditMeta,
  ) {
    const row = await this.repo.setMemberStatus(
      templeId,
      userId,
      status,
      actor.id,
      this.clock(),
      (before, after) => ({
        action: status === 'disabled' ? 'temple_portal.user.disable' : 'temple_portal.user.enable',
        targetType: 'temple_user',
        targetId: userId,
        requestId: meta.requestId,
        ip: meta.ip,
        before: memberAudit(before),
        after: memberAudit(after),
      }),
    );
    if (!row) throw portalUserNotFound();
    return this.view(await this.member(templeId, userId));
  }

  /** Takes effect on the user's very next request (membership is read on every call), even with a live session. */
  disable(actor: AuthUser, templeId: string, userId: string, meta: AuditMeta) {
    return this.setStatus(actor, templeId, userId, 'disabled', meta);
  }

  enable(actor: AuthUser, templeId: string, userId: string, meta: AuditMeta) {
    return this.setStatus(actor, templeId, userId, 'active', meta);
  }

  async update(
    actor: AuthUser,
    templeId: string,
    userId: string,
    body: PatchPortalUserBody,
    meta: AuditMeta,
  ) {
    const row = await this.repo.updateMember(
      templeId,
      userId,
      {
        ...(body.portalRole !== undefined ? { portalRole: body.portalRole } : {}),
        ...(body.displayName !== undefined ? { displayName: body.displayName } : {}),
      },
      actor.id,
      (before, after) => ({
        action: 'temple_portal.user.update',
        targetType: 'temple_user',
        targetId: userId,
        requestId: meta.requestId,
        ip: meta.ip,
        before: memberAudit(before),
        after: memberAudit(after),
      }),
    );
    if (!row) throw portalUserNotFound();
    return this.view(await this.member(templeId, userId));
  }

  /** Best-effort undo of the Firebase user created for an account that did not commit. */
  private async compensate(uid: string, reused: boolean): Promise<void> {
    if (reused) return; // that user pre-existed this attempt (an orphan); leave it for the retry
    try {
      await this.firebase.deleteUser(uid);
    } catch {
      // Not fatal: the next attempt finds the orphan by email and reuses it.
      this.logger.error(
        { firebaseUid: uid },
        'Could not delete the Firebase user after a failed portal login',
      );
    }
  }

  /** Any provider failure becomes a generic 502; the cause (never the password) goes to the log. */
  private translate(err: unknown): unknown {
    if (err instanceof HttpException) return err;
    this.logger.error(
      { operation: (err as { operation?: string } | null)?.operation },
      'Identity provider call failed',
    );
    return new HttpException(
      { code: 'AUTH_UNAVAILABLE', message: 'The identity provider is temporarily unavailable' },
      HttpStatus.BAD_GATEWAY,
    );
  }

  private loginUrl(): string {
    const domain = this.env.APP_DOMAIN?.trim();
    const base = domain
      ? /^https?:\/\//.test(domain)
        ? domain
        : `https://${domain}`
      : (this.env.CORS_ORIGINS[0] ?? 'http://localhost:3000');
    return `${base.replace(/\/+$/, '')}/en/temple-portal/sign-in`;
  }
}
