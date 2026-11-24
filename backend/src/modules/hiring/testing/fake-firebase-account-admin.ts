import {
  AccountAdminFailure,
  AccountAdminUnsupportedError,
  EmailAlreadyExistsError,
  type CreatedFirebaseUser,
  type FirebaseAccountAdmin,
} from '../firebase/firebase-account-admin.js';

/** Test double for the Firebase user store behind admin-issued logins. */
export class FakeFirebaseAccountAdmin implements FirebaseAccountAdmin {
  /** email -> account. The password is kept so tests can assert what was issued (never logged). */
  readonly accounts = new Map<
    string,
    { uid: string; password: string; displayName: string | null }
  >();
  readonly deleted: string[] = [];
  readonly calls: string[] = [];
  /** tokensValidAfterTime per uid; moves when a password is set or changed. */
  readonly validAfter = new Map<string, Date>();
  canVerifyPasswordChange = true;
  supportsLookup = true;
  supportsPasswordReset = true;
  failCreate: Error | null = null;
  failDelete = false;
  private seq = 0;
  private clock = Date.UTC(2026, 9, 1);

  isConfigured(): boolean {
    return true;
  }

  private bump(uid: string): void {
    this.clock += 60_000;
    this.validAfter.set(uid, new Date(this.clock));
  }

  createUser(input: {
    email: string;
    password: string;
    displayName: string | null;
  }): Promise<CreatedFirebaseUser> {
    this.calls.push('createUser');
    if (this.failCreate) return Promise.reject(this.failCreate);
    if (this.accounts.has(input.email)) return Promise.reject(new EmailAlreadyExistsError());
    const uid = `fb-${++this.seq}`;
    this.accounts.set(input.email, {
      uid,
      password: input.password,
      displayName: input.displayName,
    });
    this.bump(uid);
    return Promise.resolve({ uid });
  }

  findUidByEmail(email: string): Promise<string | null> {
    this.calls.push('findUidByEmail');
    if (!this.supportsLookup) return Promise.resolve(null);
    return Promise.resolve(this.accounts.get(email)?.uid ?? null);
  }

  deleteUser(uid: string): Promise<void> {
    this.calls.push('deleteUser');
    if (this.failDelete)
      return Promise.reject(new AccountAdminFailure('deleteUser', 'auth/internal-error'));
    this.deleted.push(uid);
    for (const [email, acc] of this.accounts) if (acc.uid === uid) this.accounts.delete(email);
    this.validAfter.delete(uid);
    return Promise.resolve();
  }

  setPassword(uid: string, password: string): Promise<void> {
    this.calls.push('setPassword');
    if (!this.supportsPasswordReset) {
      return Promise.reject(new AccountAdminUnsupportedError('Resetting a password'));
    }
    for (const acc of this.accounts.values()) {
      if (acc.uid === uid) {
        acc.password = password;
        this.bump(uid);
        return Promise.resolve();
      }
    }
    return Promise.reject(new AccountAdminFailure('updateUser', 'auth/user-not-found'));
  }

  getTokensValidAfter(uid: string): Promise<Date | null> {
    return Promise.resolve(this.validAfter.get(uid) ?? null);
  }

  /** What the pandit does in the browser: Firebase moves tokensValidAfterTime. */
  simulateClientPasswordChange(uid: string, password = 'a-brand-new-Passw0rd'): void {
    for (const acc of this.accounts.values()) if (acc.uid === uid) acc.password = password;
    this.bump(uid);
  }

  passwordOf(email: string): string | undefined {
    return this.accounts.get(email)?.password;
  }
}
