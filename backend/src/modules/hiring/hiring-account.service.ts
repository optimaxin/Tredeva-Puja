import { HttpException, HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { PII_CRYPTO, PII_FIELDS, type PiiCrypto } from '../../common/crypto/pii-crypto.js';
import { ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.schema.js';
import type { AuditMeta } from '../admin/audit/audit-context.js';
import type { AuthUser } from '../auth/auth.types.js';
import { ClaimsService } from '../auth/claims.service.js';
import { applicationNotFound, invalidTransition, stateChanged } from '../pandits/errors.js';
import { USERS_REPOSITORY, type UsersRepository } from '../users/repositories/users.repository.js';
import { REQUIRED_ACCEPTED_KINDS } from './constants.js';
import type { CreateAccountBody, ResetPasswordBody } from './dto/schemas.js';
import {
  accountAlreadyCreated,
  documentsNotAccepted,
  duplicateApplication,
  emailInUse,
  noAccountYet,
} from './errors.js';
import {
  AccountAdminUnsupportedError,
  EmailAlreadyExistsError,
  FIREBASE_ACCOUNT_ADMIN,
  type FirebaseAccountAdmin,
} from './firebase/firebase-account-admin.js';
import { HIRING_REPOSITORY, type HiringRepository } from './repositories/hiring.repository.js';
import { generateTemporaryPassword } from './temp-password.js';

export interface AccountCreated {
  userId: string;
  panditId: string;
  loginEmail: string;
  /** Shown to the admin ONCE. Never stored, never logged, never in the audit row. */
  temporaryPassword: string;
  loginUrl: string;
}

/**
 * Turns a `passed` hiring application into a pandit account: Firebase login with a temporary
 * password, then (one DB transaction) users row + roles + pandit profile at `trial_puja` with the
 * documents and schedule carried over. If the transaction fails the Firebase user is deleted again.
 *
 * Secrets: the temporary password lives only in local variables here and in the one response. It is
 * never logged, never passed to the audit repository and never part of an error message.
 */
@Injectable()
export class HiringAccountService {
  private readonly logger = new Logger(HiringAccountService.name);

  constructor(
    @Inject(HIRING_REPOSITORY) private readonly hiring: HiringRepository,
    @Inject(USERS_REPOSITORY) private readonly users: UsersRepository,
    @Inject(PII_CRYPTO) private readonly crypto: PiiCrypto,
    @Inject(FIREBASE_ACCOUNT_ADMIN) private readonly firebase: FirebaseAccountAdmin,
    @Inject(ENV) private readonly env: Env,
    private readonly claims: ClaimsService,
  ) {}

  async create(
    actor: AuthUser,
    applicationId: string,
    body: CreateAccountBody,
    meta: AuditMeta,
  ): Promise<AccountCreated> {
    const app = await this.hiring.findById(applicationId);
    if (!app) throw applicationNotFound();
    if (app.status === 'account_created') throw accountAlreadyCreated();
    if (app.status !== 'passed') throw invalidTransition(app.status, 'create_account');

    const docs = await this.hiring.listDocuments(app.id);
    const notAccepted = REQUIRED_ACCEPTED_KINDS.filter(
      (kind) => !docs.some((d) => d.kind === kind && d.review === 'accepted'),
    );
    if (notAccepted.length > 0) throw documentsNotAccepted([...notAccepted]);

    const loginEmail = body.loginEmail;
    const emailHash = this.crypto.emailHash(loginEmail);
    // Someone already signed in to Trideva with this email: never reveal whose it is.
    if (await this.users.findByEmailHash(emailHash)) throw emailInUse();

    const password = body.temporaryPassword ?? generateTemporaryPassword();

    let uid: string;
    let reused = false;
    try {
      uid = (
        await this.firebase.createUser({ email: loginEmail, password, displayName: app.fullName })
      ).uid;
    } catch (err) {
      if (!(err instanceof EmailAlreadyExistsError)) throw this.translate(err);
      // A previous attempt may have created the Firebase user and then crashed before the database
      // commit. Reuse it ONLY when no Trideva user owns that uid; anything else is someone's account.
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
      result = await this.hiring.createAccount({
        applicationId: app.id,
        firebaseUid: uid,
        displayName: app.fullName,
        loginEmailEnc: this.crypto.encrypt(PII_FIELDS.userEmail, loginEmail),
        loginEmailHash: emailHash,
        passwordBaselineAt: baselineAt,
        actorUserId: actor.id,
        audit: {
          action: 'hiring.create_account',
          targetType: 'hiring_application',
          targetId: app.id,
          requestId: meta.requestId,
          ip: meta.ip,
          before: { status: 'passed' },
          // No email, no password: only ids and the status.
          after: { status: 'account_created', reusedFirebaseUser: reused },
        },
      });
    } catch (err) {
      await this.compensate(uid, reused);
      throw err;
    }
    if (!result.ok) {
      await this.compensate(uid, reused);
      switch (result.reason) {
        case 'not_found':
          throw applicationNotFound();
        case 'state_changed':
          throw stateChanged();
        case 'duplicate_identity':
          throw duplicateApplication();
        default:
          throw emailInUse();
      }
    }

    // After the commit. Claims are only a UI hint (authorization re-reads the database).
    try {
      await this.claims.mirror(uid, result.roles);
    } catch {
      this.logger.error(
        { applicationId: app.id },
        'Could not mirror role claims after account creation',
      );
    }
    return {
      userId: result.userId,
      panditId: result.panditId,
      loginEmail,
      temporaryPassword: password,
      loginUrl: this.loginUrl(),
    };
  }

  /** Issues a new temporary password to an existing pandit account and forces a change again. */
  async resetPassword(
    actor: AuthUser,
    applicationId: string,
    body: ResetPasswordBody,
    meta: AuditMeta,
  ): Promise<{ temporaryPassword: string }> {
    const app = await this.hiring.findById(applicationId);
    if (!app) throw applicationNotFound();
    if (app.status !== 'account_created' || !app.userId) throw noAccountYet();
    const user = await this.users.findById(app.userId);
    if (!user) throw applicationNotFound();

    const password = body.temporaryPassword ?? generateTemporaryPassword();
    try {
      await this.firebase.setPassword(user.firebaseUid, password);
    } catch (err) {
      if (err instanceof AccountAdminUnsupportedError) {
        throw new HttpException(
          {
            code: 'AUTH_NOT_CONFIGURED',
            message: 'Resetting a password needs FIREBASE_SERVICE_ACCOUNT_JSON on this server',
          },
          HttpStatus.SERVICE_UNAVAILABLE,
        );
      }
      throw this.translate(err);
    }
    const baselineAt = this.firebase.canVerifyPasswordChange
      ? await this.firebase.getTokensValidAfter(user.firebaseUid)
      : null;
    const ok = await this.hiring.markPasswordIssued({
      userId: user.id,
      baselineAt,
      actorUserId: actor.id,
      audit: {
        action: 'hiring.reset_password',
        targetType: 'user',
        targetId: user.id,
        requestId: meta.requestId,
        ip: meta.ip,
        before: { mustChangePassword: user.mustChangePassword },
        after: { mustChangePassword: true },
      },
    });
    if (!ok) throw applicationNotFound();
    return { temporaryPassword: password };
  }

  /** Best-effort undo of the Firebase user created for a conversion that did not commit. */
  private async compensate(uid: string, reused: boolean): Promise<void> {
    if (reused) return; // that user pre-existed this attempt (an orphan); leave it for the retry
    try {
      await this.firebase.deleteUser(uid);
    } catch {
      // Not fatal: the next attempt finds the orphan by email and reuses it.
      this.logger.error(
        { firebaseUid: uid },
        'Could not delete the Firebase user after a failed conversion',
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
    return `${base.replace(/\/+$/, '')}/en/sign-in`;
  }
}
