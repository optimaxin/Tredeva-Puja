import { z } from 'zod';
import { parseServiceAccount } from './service-account.js';

const emptyToUndefined = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v);

const optionalString = z.preprocess(emptyToUndefined, z.string().optional());

const urlWithProtocol = (protocols: string[], label: string) =>
  z.preprocess(
    emptyToUndefined,
    z
      .string()
      .refine(
        (value) => {
          try {
            return protocols.includes(new URL(value).protocol);
          } catch {
            return false;
          }
        },
        {
          message: `must be a valid URL starting with ${protocols.map((p) => `${p}//`).join(' or ')} (${label})`,
        },
      )
      .optional(),
  );

const csv = z.preprocess(
  (v) =>
    typeof v === 'string'
      ? v
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      : v,
  z.array(z.string()).default([]),
);

const booleanString = z.preprocess(
  (v) => (typeof v === 'string' ? ['1', 'true', 'yes', 'on'].includes(v.toLowerCase()) : v),
  z.boolean(),
);

/** 32 random bytes, standard base64 (44 chars). Generate with `openssl rand -base64 32`. */
const piiEncryptionKey = z.preprocess(
  emptyToUndefined,
  z
    .string()
    .refine((v) => /^[A-Za-z0-9+/]{43}=$/.test(v) && Buffer.from(v, 'base64').length === 32, {
      message: 'must be 32 random bytes encoded as base64 (generate with: openssl rand -base64 32)',
    })
    .optional(),
);

const serviceAccountJson = z.preprocess(
  emptyToUndefined,
  z
    .string()
    .refine((v) => parseServiceAccount(v) !== null, {
      message:
        'must be a Firebase service account JSON (raw or base64) with project_id, client_email and private_key',
    })
    .optional(),
);

export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    APP_ENV: z.enum(['dev', 'staging', 'prod']).default('dev'),
    APP_DOMAIN: optionalString,
    APP_VERSION: optionalString,
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),

    DATABASE_URL: urlWithProtocol(['postgres:', 'postgresql:'], 'Postgres connection string'),
    DB_POOL_MAX: z.coerce.number().int().min(1).max(100).default(20),
    DB_SSL: booleanString.optional(),

    REDIS_URL: urlWithProtocol(['redis:', 'rediss:'], 'Redis connection string'),

    SENTRY_DSN: optionalString,
    SENTRY_TRACES_SAMPLE_RATE: z.coerce.number().min(0).max(1).default(0),

    CORS_ORIGINS: csv,
    TRUST_PROXY: z.coerce.number().int().min(0).max(10).default(1),

    FIREBASE_PROJECT_ID: optionalString,
    /** Service account JSON (raw or base64). Without it protected routes answer 503 AUTH_NOT_CONFIGURED. */
    FIREBASE_SERVICE_ACCOUNT_JSON: serviceAccountJson,
    /**
     * DEV ONLY. host:port of the Firebase Auth Emulator (e.g. 127.0.0.1:9099). Tokens from the
     * emulator are unsigned, so this is rejected unless APP_ENV=dev and NODE_ENV is not production.
     * Needs FIREBASE_PROJECT_ID. No service account is required in this mode.
     */
    FIREBASE_AUTH_EMULATOR_HOST: z.preprocess(
      emptyToUndefined,
      z
        .string()
        .regex(/^[A-Za-z0-9.-]+:\d{2,5}$/, 'must look like host:port, e.g. 127.0.0.1:9099')
        .optional(),
    ),

    /**
     * DEV ONLY. The Firebase web API key, used by the dev fallback to create pandit logins through
     * the public Identity Toolkit sign-up endpoint when there is no service account. Rejected
     * outside APP_ENV=dev: staging/prod create logins with the Admin SDK.
     */
    FIREBASE_WEB_API_KEY: optionalString,

    /** Cloudflare Turnstile secret for the public hiring form. Without it the bot check is skipped. */
    TURNSTILE_SECRET_KEY: optionalString,

    /** AWS Location Service (Places v2) API key for address geocoding. Optional: without it users place the pin by hand. */
    AWS_LOCATION_API_KEY: optionalString,
    AWS_LOCATION_REGION: z.preprocess(
      emptyToUndefined,
      z
        .string()
        .regex(/^[a-z]{2}(-[a-z]+)+-\d$/, 'must be an AWS region such as us-east-1')
        .default('us-east-1'),
    ),

    /** AES-256-GCM key for PII at rest. Required in staging/prod; ephemeral in dev. */
    PII_ENCRYPTION_KEY: piiEncryptionKey,
    /** HMAC pepper for blind indexes and Aadhaar hashes. Required in staging/prod; ephemeral in dev. */
    PII_HASH_PEPPER: z.preprocess(
      emptyToUndefined,
      z.string().min(32, 'must be at least 32 characters').optional(),
    ),

    /** Supabase project URL, used only server-side for the private KYC bucket (Storage REST API). */
    SUPABASE_URL: urlWithProtocol(['https:', 'http:'], 'Supabase project URL'),
    /** Service role key: server only, never sent to a client. Without it KYC uploads answer 503 STORAGE_NOT_CONFIGURED. */
    SUPABASE_SERVICE_ROLE_KEY: z.preprocess(
      emptyToUndefined,
      z.string().min(20, 'looks too short for a Supabase service role key').optional(),
    ),
    /** Private Storage bucket for pandit KYC documents (created by migration 0005). */
    KYC_BUCKET: z.preprocess(
      emptyToUndefined,
      z
        .string()
        .regex(/^[a-z0-9][a-z0-9-]{1,62}$/, 'must be a lowercase bucket name')
        .default('kyc-documents'),
    ),

    /**
     * Cloudflare R2 (S3-compatible) for PUBLIC catalog images (docs/PHASE4_CONTRACT.md, decision 8). Server
     * only. Without the four R2_* credentials in dev, image uploads answer 503 STORAGE_NOT_CONFIGURED.
     */
    R2_ACCOUNT_ID: z.preprocess(
      emptyToUndefined,
      z
        .string()
        .regex(/^[a-f0-9]{32}$/i, 'must be the 32-character Cloudflare account id')
        .optional(),
    ),
    R2_ACCESS_KEY_ID: optionalString,
    R2_SECRET_ACCESS_KEY: optionalString,
    R2_BUCKET: z.preprocess(
      emptyToUndefined,
      z
        .string()
        .regex(/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/, 'must be an R2 bucket name')
        .optional(),
    ),
    /** Public origin that serves the bucket (custom domain or r2.dev), e.g. https://img.tredevapuja.com */
    R2_PUBLIC_BASE_URL: urlWithProtocol(['https:', 'http:'], 'R2 public base URL'),

    RATE_LIMIT_TTL_SECONDS: z.coerce.number().int().min(1).default(60),
    RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(120),

    METRICS_TOKEN: optionalString,
  })
  .superRefine((env, ctx) => {
    if (env.FIREBASE_AUTH_EMULATOR_HOST !== undefined) {
      if (env.APP_ENV !== 'dev' || env.NODE_ENV === 'production') {
        ctx.addIssue({
          code: 'custom',
          path: ['FIREBASE_AUTH_EMULATOR_HOST'],
          message:
            'the Firebase Auth Emulator accepts unsigned tokens and is only allowed with APP_ENV=dev and NODE_ENV!=production',
        });
      }
      if (env.FIREBASE_PROJECT_ID === undefined) {
        ctx.addIssue({
          code: 'custom',
          path: ['FIREBASE_PROJECT_ID'],
          message: 'required when FIREBASE_AUTH_EMULATOR_HOST is set',
        });
      }
    }
    if (
      env.FIREBASE_WEB_API_KEY !== undefined &&
      (env.APP_ENV !== 'dev' || env.NODE_ENV === 'production')
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['FIREBASE_WEB_API_KEY'],
        message:
          'dev only: staging and prod create pandit logins with FIREBASE_SERVICE_ACCOUNT_JSON, never with the web API key',
      });
    }
    if (env.APP_ENV === 'dev') return;
    const required: Array<[keyof typeof env, string]> = [
      ['APP_DOMAIN', 'required when APP_ENV is staging or prod'],
      ['DATABASE_URL', 'required when APP_ENV is staging or prod'],
      ['REDIS_URL', 'required when APP_ENV is staging or prod'],
      ['METRICS_TOKEN', 'required when APP_ENV is staging or prod (bearer token for /metrics)'],
      [
        'PII_ENCRYPTION_KEY',
        'required when APP_ENV is staging or prod (32 bytes, base64; openssl rand -base64 32)',
      ],
      [
        'PII_HASH_PEPPER',
        'required when APP_ENV is staging or prod (>= 32 chars; openssl rand -base64 32)',
      ],
      ['SUPABASE_URL', 'required when APP_ENV is staging or prod (private KYC bucket)'],
      [
        'SUPABASE_SERVICE_ROLE_KEY',
        'required when APP_ENV is staging or prod (private KYC bucket; server only)',
      ],
      ['R2_ACCOUNT_ID', 'required when APP_ENV is staging or prod (public catalog images)'],
      ['R2_ACCESS_KEY_ID', 'required when APP_ENV is staging or prod (public catalog images)'],
      [
        'R2_SECRET_ACCESS_KEY',
        'required when APP_ENV is staging or prod (public catalog images; server only)',
      ],
      ['R2_BUCKET', 'required when APP_ENV is staging or prod (public catalog images)'],
      ['R2_PUBLIC_BASE_URL', 'required when APP_ENV is staging or prod (public catalog images)'],
    ];
    for (const [key, message] of required) {
      const value = env[key];
      if (value === undefined || (Array.isArray(value) && value.length === 0)) {
        ctx.addIssue({ code: 'custom', path: [key], message });
      }
    }
    if (env.CORS_ORIGINS.length === 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['CORS_ORIGINS'],
        message: 'required when APP_ENV is staging or prod (comma-separated list of origins)',
      });
    }
    if (env.CORS_ORIGINS.includes('*')) {
      ctx.addIssue({
        code: 'custom',
        path: ['CORS_ORIGINS'],
        message: 'wildcard origin is not allowed when APP_ENV is staging or prod',
      });
    }
    if (env.METRICS_TOKEN !== undefined && env.METRICS_TOKEN.length < 16) {
      ctx.addIssue({
        code: 'custom',
        path: ['METRICS_TOKEN'],
        message: 'must be at least 16 characters',
      });
    }
  });

export type Env = z.infer<typeof envSchema>;
