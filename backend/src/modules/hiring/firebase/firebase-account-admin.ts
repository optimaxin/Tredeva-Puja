import { HttpException, HttpStatus, Logger } from '@nestjs/common';
import type { Auth } from 'firebase-admin/auth';

export const FIREBASE_ACCOUNT_ADMIN = Symbol('FIREBASE_ACCOUNT_ADMIN');

/** Firebase already has a user with this email. Never says whose. */
export class EmailAlreadyExistsError extends Error {
  constructor() {
    super('email already exists');
    this.name = 'EmailAlreadyExistsError';
  }
}

/** The configured implementation cannot do this (dev REST fallback has no admin powers). */
export class AccountAdminUnsupportedError extends Error {
  constructor(operation: string) {
    super(`${operation} needs FIREBASE_SERVICE_ACCOUNT_JSON`);
    this.name = 'AccountAdminUnsupportedError';
  }
}

export interface CreatedFirebaseUser {
  uid: string;
}

/**
 * Creates and manages the Firebase login for admin-issued pandit accounts. Passwords pass through
 * here and nowhere else: implementations must never log them or put them in an error message.
 */
export interface FirebaseAccountAdmin {
  isConfigured(): boolean;
  /**
   * True when `getTokensValidAfter` is real, i.e. the API can check that the user really changed
   * the temporary password. False in the dev REST fallback (the call is then trusted).
   */
  readonly canVerifyPasswordChange: boolean;
  /** Throws EmailAlreadyExistsError. */
  createUser(input: {
    email: string;
    password: string;
    displayName: string | null;
  }): Promise<CreatedFirebaseUser>;
  /** Null when there is no such user or the implementation cannot look users up. */
  findUidByEmail(email: string): Promise<string | null>;
  /** Best effort compensation; a missing user is not an error. */
  deleteUser(uid: string): Promise<void>;
  /** Throws AccountAdminUnsupportedError where unsupported. */
  setPassword(uid: string, password: string): Promise<void>;
  /** Firebase's `tokensValidAfterTime` (moves when the password changes / tokens are revoked). */
  getTokensValidAfter(uid: string): Promise<Date | null>;
}

const firebaseCode = (err: unknown): string | undefined => {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : undefined;
};

/** Backed by the Admin SDK (service account or the Auth Emulator). Staging/prod. */
export class AdminSdkAccountAdmin implements FirebaseAccountAdmin {
  readonly canVerifyPasswordChange = true;

  constructor(private readonly auth: Auth) {}

  isConfigured(): boolean {
    return true;
  }

  async createUser(input: {
    email: string;
    password: string;
    displayName: string | null;
  }): Promise<CreatedFirebaseUser> {
    try {
      const user = await this.auth.createUser({
        email: input.email,
        password: input.password,
        emailVerified: true,
        ...(input.displayName ? { displayName: input.displayName } : {}),
      });
      return { uid: user.uid };
    } catch (err) {
      if (firebaseCode(err) === 'auth/email-already-exists') throw new EmailAlreadyExistsError();
      // The SDK error message never contains the password, but keep ours generic anyway.
      throw new AccountAdminFailure('createUser', firebaseCode(err));
    }
  }

  async findUidByEmail(email: string): Promise<string | null> {
    try {
      return (await this.auth.getUserByEmail(email)).uid;
    } catch (err) {
      if (firebaseCode(err) === 'auth/user-not-found') return null;
      throw new AccountAdminFailure('getUserByEmail', firebaseCode(err));
    }
  }

  async deleteUser(uid: string): Promise<void> {
    try {
      await this.auth.deleteUser(uid);
    } catch (err) {
      if (firebaseCode(err) === 'auth/user-not-found') return;
      throw new AccountAdminFailure('deleteUser', firebaseCode(err));
    }
  }

  async setPassword(uid: string, password: string): Promise<void> {
    try {
      await this.auth.updateUser(uid, { password });
    } catch (err) {
      throw new AccountAdminFailure('updateUser', firebaseCode(err));
    }
  }

  async getTokensValidAfter(uid: string): Promise<Date | null> {
    try {
      const raw = (await this.auth.getUser(uid)).tokensValidAfterTime;
      if (!raw) return null;
      const d = new Date(raw);
      return Number.isNaN(d.getTime()) ? null : d;
    } catch (err) {
      throw new AccountAdminFailure('getUser', firebaseCode(err));
    }
  }
}

/** A Firebase call failed. Carries only the operation and Firebase's error code. */
export class AccountAdminFailure extends Error {
  constructor(
    readonly operation: string,
    readonly firebaseCode?: string,
  ) {
    super(`Firebase ${operation} failed${firebaseCode ? ` (${firebaseCode})` : ''}`);
    this.name = 'AccountAdminFailure';
  }
}

const IDENTITY_TOOLKIT = 'https://identitytoolkit.googleapis.com/v1';

/**
 * DEV ONLY. Creates users through the public Identity Toolkit `accounts:signUp` endpoint with the
 * web API key, so account creation works on a developer machine without a service account.
 * It cannot look users up, reset passwords or read tokensValidAfterTime. The wiring refuses to
 * select it outside APP_ENV=dev.
 */
export class RestSignUpAccountAdmin implements FirebaseAccountAdmin {
  readonly canVerifyPasswordChange = false;
  private readonly logger = new Logger(RestSignUpAccountAdmin.name);
  /** uid -> idToken from sign-up, kept in memory only so a failed conversion can delete the user. */
  private readonly idTokens = new Map<string, string>();

  constructor(
    private readonly apiKey: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  isConfigured(): boolean {
    return true;
  }

  private async post(
    path: string,
    body: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    let res: Response;
    try {
      res = await this.fetchImpl(
        `${IDENTITY_TOOLKIT}/${path}?key=${encodeURIComponent(this.apiKey)}`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(10_000),
        },
      );
    } catch {
      throw new AccountAdminFailure(path, 'network');
    }
    const json = (await res.json().catch(() => ({}))) as {
      error?: { message?: string };
    } & Record<string, unknown>;
    if (!res.ok) {
      const message = json.error?.message ?? '';
      if (message.startsWith('EMAIL_EXISTS')) throw new EmailAlreadyExistsError();
      throw new AccountAdminFailure(path, message.split(' ')[0] || String(res.status));
    }
    return json;
  }

  async createUser(input: {
    email: string;
    password: string;
    displayName: string | null;
  }): Promise<CreatedFirebaseUser> {
    const created = await this.post('accounts:signUp', {
      email: input.email,
      password: input.password,
      returnSecureToken: true,
    });
    const uid = created.localId;
    const idToken = created.idToken;
    if (typeof uid !== 'string' || typeof idToken !== 'string') {
      throw new AccountAdminFailure('accounts:signUp', 'bad-response');
    }
    this.idTokens.set(uid, idToken);
    if (input.displayName) {
      try {
        await this.post('accounts:update', {
          idToken,
          displayName: input.displayName,
          returnSecureToken: false,
        });
      } catch {
        this.logger.warn('Could not set the display name on the new Firebase user (non-fatal)');
      }
    }
    return { uid };
  }

  findUidByEmail(): Promise<string | null> {
    return Promise.resolve(null);
  }

  async deleteUser(uid: string): Promise<void> {
    const idToken = this.idTokens.get(uid);
    if (!idToken) return;
    try {
      await this.post('accounts:delete', { idToken });
    } finally {
      this.idTokens.delete(uid);
    }
  }

  setPassword(): Promise<void> {
    return Promise.reject(new AccountAdminUnsupportedError('Resetting a password'));
  }

  getTokensValidAfter(): Promise<Date | null> {
    return Promise.resolve(null);
  }
}

/** No Firebase admin access configured: every call answers 503 AUTH_NOT_CONFIGURED. */
export class NotConfiguredAccountAdmin implements FirebaseAccountAdmin {
  readonly canVerifyPasswordChange = false;

  isConfigured(): boolean {
    return false;
  }
  private fail(): Promise<never> {
    return Promise.reject(
      new HttpException(
        {
          code: 'AUTH_NOT_CONFIGURED',
          message:
            'Creating pandit logins needs FIREBASE_SERVICE_ACCOUNT_JSON (or FIREBASE_WEB_API_KEY in dev)',
        },
        HttpStatus.SERVICE_UNAVAILABLE,
      ),
    );
  }
  createUser(): Promise<CreatedFirebaseUser> {
    return this.fail();
  }
  findUidByEmail(): Promise<string | null> {
    return this.fail();
  }
  deleteUser(): Promise<void> {
    return this.fail();
  }
  setPassword(): Promise<void> {
    return this.fail();
  }
  getTokensValidAfter(): Promise<Date | null> {
    return this.fail();
  }
}
