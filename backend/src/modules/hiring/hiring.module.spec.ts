import type { Auth } from 'firebase-admin/auth';
import { describe, expect, it } from 'vitest';
import { validateEnv } from '../../config/env.js';
import type { FirebaseAdminService } from '../auth/firebase-admin.service.js';
import { NoopCaptchaVerifier, TurnstileCaptchaVerifier } from './captcha.js';
import {
  AdminSdkAccountAdmin,
  NotConfiguredAccountAdmin,
  RestSignUpAccountAdmin,
} from './firebase/firebase-account-admin.js';
import { createCaptchaVerifier, createFirebaseAccountAdmin } from './hiring.module.js';

const firebase = (auth: Auth | null) =>
  ({ adminAuth: () => auth }) as unknown as FirebaseAdminService;

describe('createCaptchaVerifier', () => {
  it('is Turnstile only when the secret is set', () => {
    expect(createCaptchaVerifier(validateEnv({}))).toBeInstanceOf(NoopCaptchaVerifier);
    expect(createCaptchaVerifier(validateEnv({ TURNSTILE_SECRET_KEY: 'secret' }))).toBeInstanceOf(
      TurnstileCaptchaVerifier,
    );
  });
});

describe('createFirebaseAccountAdmin', () => {
  it('prefers the Admin SDK whenever it is really available', () => {
    const env = validateEnv({ FIREBASE_WEB_API_KEY: 'AIzaSyDemo' });
    expect(createFirebaseAccountAdmin(env, firebase({} as Auth))).toBeInstanceOf(
      AdminSdkAccountAdmin,
    );
  });

  it('falls back to the REST sign-up only in dev with a web API key and no Admin SDK', () => {
    const env = validateEnv({ FIREBASE_WEB_API_KEY: 'AIzaSyDemo' });
    expect(createFirebaseAccountAdmin(env, firebase(null))).toBeInstanceOf(RestSignUpAccountAdmin);
  });

  it('is not configured without either, and never uses the REST path when NODE_ENV=production', () => {
    expect(createFirebaseAccountAdmin(validateEnv({}), firebase(null))).toBeInstanceOf(
      NotConfiguredAccountAdmin,
    );
    // The env schema refuses this combination outright; the factory also refuses it on its own.
    const env = {
      ...validateEnv({ FIREBASE_WEB_API_KEY: 'AIzaSyDemo' }),
      NODE_ENV: 'production' as const,
    };
    expect(createFirebaseAccountAdmin(env, firebase(null))).toBeInstanceOf(
      NotConfiguredAccountAdmin,
    );
  });
});
