import { HttpException, HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { PII_CRYPTO, PII_FIELDS, type PiiCrypto } from '../../common/crypto/pii-crypto.js';
import type { Role } from '../../db/schema/enums.js';
import type { Permission } from '../../db/schema/permissions.js';
import type { VerifiedToken } from '../auth/auth.types.js';
import { ClaimsService } from '../auth/claims.service.js';
import { effectivePermissions } from '../staff/permissions.js';
import type { MeResponse, UpdateMeInput } from './dto/schemas.js';
import type { UserRecord } from './repositories/records.js';
import {
  USERS_REPOSITORY,
  type SessionUpsert,
  type UsersRepository,
} from './repositories/users.repository.js';

const userNotFound = () =>
  new HttpException(
    {
      code: 'USER_NOT_FOUND',
      message: 'No profile for this account yet. Call POST /auth/session first.',
    },
    HttpStatus.NOT_FOUND,
  );

const passwordSignupDisabled = () =>
  new HttpException(
    {
      code: 'PASSWORD_SIGNUP_DISABLED',
      message:
        'Accounts cannot be created with email and password. Sign in with Google or phone, or use the login your administrator gave you.',
    },
    HttpStatus.FORBIDDEN,
  );

const PHOTO_MAX = 2048;

@Injectable()
export class UsersService {
  private readonly logger = new Logger(UsersService.name);

  constructor(
    @Inject(USERS_REPOSITORY) private readonly users: UsersRepository,
    @Inject(PII_CRYPTO) private readonly crypto: PiiCrypto,
    private readonly claims: ClaimsService,
  ) {}

  /** POST /auth/session: idempotent create-or-refresh, then mirror roles into Firebase claims. */
  async createSession(token: VerifiedToken): Promise<MeResponse> {
    // Email+password is LOGIN ONLY. Firebase sign-up through the public web API key can mint a
    // password user for anyone, so the API (not the UI) is where creation is refused: a password
    // token only ever resumes a `users` row that already exists (admin-issued pandit logins have
    // theirs, created by hiring account creation before the first sign-in).
    if (token.signInProvider === 'password') {
      const existing = await this.users.findByFirebaseUid(token.uid);
      if (!existing) throw passwordSignupDisabled();
    }
    const upsert: SessionUpsert = {
      firebaseUid: token.uid,
      displayName: token.name?.trim().slice(0, 80) || null,
    };
    const email = token.email?.trim();
    if (email) {
      upsert.emailEnc = this.crypto.encrypt(PII_FIELDS.userEmail, email);
      upsert.emailHash = this.crypto.emailHash(email);
    }
    // Only an OTP-backed phone (token.phoneVerified) is ever stored or marked verified. A bare
    // `phone_number` claim without a matching `firebase.identities.phone` entry is not proof the
    // number was OTP-checked, and storing it would let an unverified number masquerade as the
    // user's phone. Safest option: ignore it entirely (nothing new is stored). A phone already on
    // file, and `phone_verified_at`, are never cleared by a later token that lacks a phone.
    const phone = token.phoneVerified ? token.phoneNumber?.trim() : undefined;
    if (phone) {
      upsert.phoneEnc = this.crypto.encrypt(PII_FIELDS.userPhone, phone);
      upsert.phoneHash = this.crypto.phoneHash(phone);
      upsert.phoneVerified = true;
    }
    if (token.picture && token.picture.length <= PHOTO_MAX && /^https?:\/\//i.test(token.picture)) {
      upsert.photoUrl = token.picture;
    }

    const { user, created } = await this.users.upsertFromSession(upsert);
    if (created) this.logger.log({ userId: user.id }, 'Created user on first session');
    const roles = await this.users.getRoles(user.id);
    await this.claims.mirror(user.firebaseUid, roles, token.roleClaims);
    return this.meFor(user, roles);
  }

  /**
   * POST /me/phone/verify: the client linked a phone to the Firebase account and refreshed its ID
   * token. Requires that token to carry an OTP-backed phone. Idempotent; keeps the earliest
   * `phone_verified_at`. A missing user row is 404 USER_NOT_FOUND, same as GET /me.
   */
  async verifyPhone(userId: string, token: VerifiedToken): Promise<MeResponse> {
    const phone = token.phoneVerified ? token.phoneNumber?.trim() : undefined;
    if (!phone) {
      throw new HttpException(
        {
          code: 'PHONE_TOKEN_MISSING',
          message: 'Finish verifying your phone number and try again.',
        },
        HttpStatus.BAD_REQUEST,
      );
    }
    const user = await this.users.markPhoneVerified(userId, {
      phoneEnc: this.crypto.encrypt(PII_FIELDS.userPhone, phone),
      phoneHash: this.crypto.phoneHash(phone),
    });
    if (!user) throw userNotFound();
    return this.meFor(user);
  }

  async getMe(userId: string): Promise<MeResponse> {
    const user = await this.users.findById(userId);
    if (!user) throw userNotFound();
    return this.meFor(user);
  }

  async updateMe(userId: string, input: UpdateMeInput): Promise<MeResponse> {
    const user = await this.users.update(userId, input);
    if (!user) throw userNotFound();
    return this.meFor(user);
  }

  /** Roles and effective feature permissions are always read fresh from the database. */
  private async meFor(user: UserRecord, knownRoles?: Role[]): Promise<MeResponse> {
    const roles = knownRoles ?? (await this.users.getRoles(user.id));
    const granted = roles.includes('staff') ? await this.users.getPermissions(user.id) : [];
    return this.toMe(user, roles, effectivePermissions(roles, granted));
  }

  private toMe(user: UserRecord, roles: Role[], permissions: Permission[]): MeResponse {
    return {
      id: user.id,
      firebaseUid: user.firebaseUid,
      displayName: user.displayName,
      email: this.safeDecrypt(PII_FIELDS.userEmail, user.emailEnc, user.id),
      phone: this.safeDecrypt(PII_FIELDS.userPhone, user.phoneEnc, user.id),
      photoUrl: user.photoUrl,
      locale: user.locale,
      phoneVerified: user.phoneVerifiedAt !== null,
      phoneVerifiedAt: user.phoneVerifiedAt?.toISOString() ?? null,
      mustChangePassword: user.mustChangePassword,
      roles,
      permissions,
      createdAt: user.createdAt.toISOString(),
    };
  }

  /**
   * An undecryptable value (e.g. encrypted with a lost dev key) must not lock the user out of
   * their own profile; the next /auth/session re-encrypts it from the token.
   */
  private safeDecrypt(
    field: typeof PII_FIELDS.userEmail | typeof PII_FIELDS.userPhone,
    envelope: string | null,
    userId: string,
  ): string | null {
    try {
      return this.crypto.decryptNullable(field, envelope);
    } catch {
      this.logger.error({ userId, field }, 'Could not decrypt user PII; returning null');
      return null;
    }
  }
}
