import { Inject, Injectable, Logger } from '@nestjs/common';
import { cert, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth, type Auth, type DecodedIdToken } from 'firebase-admin/auth';
import { getMessaging, type Messaging } from 'firebase-admin/messaging';
import { ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.schema.js';
import { parseServiceAccount } from '../../config/service-account.js';
import type { VerifiedToken } from './auth.types.js';
import { type ClaimsWriter, type TokenVerifier, TokenVerificationError } from './token-verifier.js';

const APP_NAME = 'tredeva-puja';

/** Firebase error codes that mean "this token is not acceptable", as opposed to "Firebase is down". */
const CLIENT_FAULT_EXCLUDED = new Set(['auth/internal-error', 'auth/network-request-failed']);

/** Maps a firebase-admin error to our failure kinds. Exported for unit tests. */
export function mapFirebaseError(err: unknown): TokenVerificationError {
  const code = (err as { code?: unknown } | null)?.code;
  if (code === 'auth/id-token-revoked') return new TokenVerificationError('revoked');
  if (typeof code === 'string' && code.startsWith('auth/') && !CLIENT_FAULT_EXCLUDED.has(code)) {
    // expired, malformed, wrong project, user disabled/not found, ...
    return new TokenVerificationError('invalid', code);
  }
  return new TokenVerificationError('unavailable', 'Could not reach the identity provider');
}

/**
 * A phone is OTP-verified only when Firebase lists it under `firebase.identities.phone`, which
 * exists after phone sign-in or after a phone credential was linked to the account.
 */
function isPhoneOtpBacked(decoded: DecodedIdToken): boolean {
  const phone: unknown = decoded.phone_number;
  if (typeof phone !== 'string' || phone.length === 0) return false;
  const identities: unknown = (decoded.firebase as { identities?: unknown } | undefined)
    ?.identities;
  const phones: unknown =
    identities && typeof identities === 'object'
      ? (identities as { phone?: unknown }).phone
      : undefined;
  return Array.isArray(phones) && phones.includes(phone);
}

export function toVerifiedToken(decoded: DecodedIdToken): VerifiedToken {
  const roles: unknown = decoded.roles;
  const provider: unknown = (decoded.firebase as { sign_in_provider?: unknown } | undefined)
    ?.sign_in_provider;
  return {
    uid: decoded.uid,
    email: typeof decoded.email === 'string' ? decoded.email : undefined,
    phoneNumber: typeof decoded.phone_number === 'string' ? decoded.phone_number : undefined,
    phoneVerified: isPhoneOtpBacked(decoded),
    name: typeof decoded.name === 'string' ? decoded.name : undefined,
    picture: typeof decoded.picture === 'string' ? decoded.picture : undefined,
    roleClaims: Array.isArray(roles) ? roles.filter((r): r is string => typeof r === 'string') : [],
    signInProvider: typeof provider === 'string' ? provider : undefined,
    authTime: typeof decoded.auth_time === 'number' ? decoded.auth_time : undefined,
  };
}

/**
 * Wraps firebase-admin. Initialised from FIREBASE_SERVICE_ACCOUNT_JSON: verifying with a bare
 * project id cannot check revocation, so without credentials every protected route answers
 * 503 AUTH_NOT_CONFIGURED instead of silently accepting weaker verification.
 *
 * Local-development fallback (APP_ENV=dev and NODE_ENV!=production only, enforced here): with just
 * FIREBASE_PROJECT_ID and no service account, real Firebase ID tokens are still verified (signature
 * against Google's public keys, audience, issuer, expiry) but REVOCATION IS NOT CHECKED and role
 * claims are not mirrored. This lets real Google/phone sign-in work on a developer machine with no
 * secrets. Staging and prod never take this path.
 *
 * Also an exception is the Firebase Auth Emulator (FIREBASE_AUTH_EMULATOR_HOST, dev only, enforced
 * by the env schema). The emulator needs no credentials and supports revocation, so the same code
 * path runs. firebase-admin itself reads FIREBASE_AUTH_EMULATOR_HOST from process.env.
 */
@Injectable()
export class FirebaseAdminService implements TokenVerifier, ClaimsWriter {
  private readonly logger = new Logger(FirebaseAdminService.name);
  private readonly app: App | null;
  /** False only in the dev fallback (project id, no credentials): revocation cannot be checked. */
  private readonly checkRevoked: boolean;

  constructor(@Inject(ENV) env: Env) {
    if (env.FIREBASE_AUTH_EMULATOR_HOST) {
      process.env.FIREBASE_AUTH_EMULATOR_HOST = env.FIREBASE_AUTH_EMULATOR_HOST;
      this.logger.warn(
        `FIREBASE AUTH EMULATOR MODE (${env.FIREBASE_AUTH_EMULATOR_HOST}): tokens are NOT verified against Google. Development only.`,
      );
      this.checkRevoked = true;
      this.app =
        getApps().find((a) => a.name === APP_NAME) ??
        initializeApp({ projectId: env.FIREBASE_PROJECT_ID }, APP_NAME);
      return;
    }
    const serviceAccount = env.FIREBASE_SERVICE_ACCOUNT_JSON
      ? parseServiceAccount(env.FIREBASE_SERVICE_ACCOUNT_JSON)
      : null;
    if (!serviceAccount) {
      const devFallback =
        env.APP_ENV === 'dev' && env.NODE_ENV !== 'production' && !!env.FIREBASE_PROJECT_ID;
      if (devFallback) {
        this.logger.warn(
          `No FIREBASE_SERVICE_ACCOUNT_JSON: DEV FALLBACK verifying real Firebase tokens for project ${env.FIREBASE_PROJECT_ID} WITHOUT revocation checks or claim mirroring. Never used in staging/prod.`,
        );
        this.checkRevoked = false;
        this.app =
          getApps().find((a) => a.name === APP_NAME) ??
          initializeApp({ projectId: env.FIREBASE_PROJECT_ID }, APP_NAME);
        return;
      }
      this.logger.warn(
        'FIREBASE_SERVICE_ACCOUNT_JSON not set: protected routes will answer 503 AUTH_NOT_CONFIGURED',
      );
      this.checkRevoked = true;
      this.app = null;
      return;
    }
    this.checkRevoked = true;
    this.app =
      getApps().find((a) => a.name === APP_NAME) ??
      initializeApp(
        {
          credential: cert({
            projectId: serviceAccount.project_id,
            clientEmail: serviceAccount.client_email,
            privateKey: serviceAccount.private_key,
          }),
          projectId: env.FIREBASE_PROJECT_ID ?? serviceAccount.project_id,
        },
        APP_NAME,
      );
  }

  isConfigured(): boolean {
    return this.app !== null;
  }

  private auth(): Auth {
    if (!this.app) throw new TokenVerificationError('not_configured');
    return getAuth(this.app);
  }

  /**
   * The Admin SDK Auth, only when it can really act as an admin: a service account or the Auth
   * Emulator. Null in the dev fallback (project id only) and when nothing is configured.
   */
  adminAuth(): Auth | null {
    if (!this.app) return null;
    if (!this.checkRevoked && !process.env.FIREBASE_AUTH_EMULATOR_HOST) return null;
    return getAuth(this.app);
  }

  /**
   * FCM, only with real credentials (a service account): the dev fallback and the emulator cannot send pushes. Null
   * otherwise, and the notification service then skips the push channel instead of failing.
   */
  messaging(): Messaging | null {
    if (!this.app || !this.checkRevoked || process.env.FIREBASE_AUTH_EMULATOR_HOST) return null;
    return getMessaging(this.app);
  }

  async verify(idToken: string): Promise<VerifiedToken> {
    const auth = this.auth();
    try {
      return toVerifiedToken(await auth.verifyIdToken(idToken, this.checkRevoked));
    } catch (err) {
      throw mapFirebaseError(err);
    }
  }

  async setRoleClaims(firebaseUid: string, roles: string[]): Promise<void> {
    if (!this.app) {
      this.logger.warn('Skipping claims mirror: Firebase Admin is not configured');
      return;
    }
    if (!this.checkRevoked && !process.env.FIREBASE_AUTH_EMULATOR_HOST) {
      // Dev fallback has no credentials, so setCustomUserClaims cannot work. The DB stays authoritative.
      return;
    }
    try {
      await getAuth(this.app).setCustomUserClaims(firebaseUid, { roles });
    } catch (err) {
      // The database is the source of truth and authorization re-reads it, so a failed mirror
      // only leaves a stale UI hint. Log and move on.
      this.logger.error({ err, firebaseUid }, 'Failed to mirror role claims to Firebase');
    }
  }

  /**
   * Folds the Firebase user `absorbedUid` into `survivorUid` and returns a custom token for the
   * survivor. The survivor keeps its uid (so every other platform on this Firebase project keeps
   * working); the absorbed user's sign-in methods (Google / Apple, email, name, photo) move onto it
   * and the absorbed user is deleted. Needs a real Admin SDK (service account or emulator).
   * Best effort rollback: if linking fails after the delete, the absorbed user is re-created.
   */
  async absorbUser(survivorUid: string, absorbedUid: string): Promise<string> {
    const auth = this.adminAuth();
    if (!auth) throw new TokenVerificationError('not_configured');
    const [survivor, absorbed] = await Promise.all([
      auth.getUser(survivorUid),
      auth.getUser(absorbedUid),
    ]);
    const federated = absorbed.providerData.filter(
      (p) => p.providerId !== 'phone' && p.providerId !== 'password',
    );
    await auth.deleteUser(absorbedUid);
    try {
      await auth.updateUser(survivorUid, {
        ...(!survivor.email && absorbed.email
          ? { email: absorbed.email, emailVerified: absorbed.emailVerified }
          : {}),
        ...(!survivor.displayName && absorbed.displayName
          ? { displayName: absorbed.displayName }
          : {}),
        ...(!survivor.photoURL && absorbed.photoURL ? { photoURL: absorbed.photoURL } : {}),
      });
      // providerToLink accepts one provider per call.
      for (const p of federated) {
        await auth.updateUser(survivorUid, {
          providerToLink: { providerId: p.providerId, uid: p.uid },
        });
      }
    } catch (err) {
      this.logger.error({ err, survivorUid, absorbedUid }, 'Account merge failed; restoring user');
      try {
        await auth.createUser({
          uid: absorbedUid,
          email: absorbed.email,
          emailVerified: absorbed.emailVerified,
          displayName: absorbed.displayName,
          photoURL: absorbed.photoURL,
        });
        for (const p of federated) {
          await auth.updateUser(absorbedUid, {
            providerToLink: { providerId: p.providerId, uid: p.uid },
          });
        }
      } catch (restoreErr) {
        this.logger.error({ restoreErr, absorbedUid }, 'Could not restore absorbed user');
      }
      throw err;
    }
    return auth.createCustomToken(survivorUid);
  }
}
