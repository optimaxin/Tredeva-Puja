import { z } from 'zod';
import { parseWhatsappTemplateMap } from '../modules/notifications/whatsapp/template-map.js';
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
    /**
     * Phase 12 (docs/runbooks/db-compute-and-read-replica.md). Optional Postgres read replica for analytics reads only; never
     * for read-your-writes paths or anything inside a transaction. Unset: `DbService.readClient` is the primary.
     */
    READ_REPLICA_URL: urlWithProtocol(['postgres:', 'postgresql:'], 'Postgres read replica connection string'),
    READ_POOL_MAX: z.coerce.number().int().min(1).max(100).default(5),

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

    /**
     * Payments (docs/PHASE5_CONTRACT.md). `fake` is a dev-only in-process provider with no money behind it:
     * it is rejected outside APP_ENV=dev. Default: razorpay when RAZORPAY_KEY_ID is set, else fake in dev.
     */
    PAYMENTS_PROVIDER: z.preprocess(emptyToUndefined, z.enum(['razorpay', 'fake']).optional()),
    RAZORPAY_KEY_ID: optionalString,
    /** Server only. Never sent to a client. */
    RAZORPAY_KEY_SECRET: optionalString,
    /** HMAC secret for POST /webhooks/razorpay (set in the Razorpay dashboard). */
    RAZORPAY_WEBHOOK_SECRET: optionalString,
    /** Phase 9b: pandit payouts. `fake` is dev only (no money). Default: razorpay outside dev, fake in dev. */
    PAYOUTS_PROVIDER: z.preprocess(emptyToUndefined, z.enum(['razorpay', 'fake']).optional()),
    /** The RazorpayX DEBIT account number payouts are sent from (not a beneficiary account). */
    RAZORPAYX_ACCOUNT_NUMBER: optionalString,
    /**
     * OPTIONAL fallback for the seller of record on GST invoices (dev convenience). The seller is managed in the admin
     * panel (`seller_profile`, GET|PUT /admin/settings/seller); these are used only when the DB profile is incomplete.
     * The platform-vs-pandit question is a business/CA decision.
     */
    SELLER_LEGAL_NAME: optionalString,
    SELLER_GSTIN: z.preprocess(
      emptyToUndefined,
      z
        .string()
        .regex(
          /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/,
          'must be a 15-character GSTIN, e.g. 29ABCDE1234F1Z5',
        )
        .optional(),
    ),
    SELLER_ADDRESS: optionalString,
    /** State of the seller, decides CGST+SGST (same state) versus IGST on the invoice. */
    SELLER_STATE: optionalString,
    /** Private Storage bucket for GST invoice PDFs (created by migration 0010). */
    INVOICE_BUCKET: z.preprocess(
      emptyToUndefined,
      z
        .string()
        .regex(/^[a-z0-9][a-z0-9-]{1,62}$/, 'must be a lowercase bucket name')
        .default('invoices'),
    ),
    /**
     * Transactional email through ZeptoMail (invoice, booking confirmed, refund processed). Optional in dev (a logging
     * stand-in sends nothing); required in staging/prod, because a silently dropped GST invoice email is a compliance gap.
     */
    ZEPTOMAIL_TOKEN: optionalString,
    ZEPTOMAIL_FROM_ADDRESS: z.preprocess(emptyToUndefined, z.email().optional()),
    ZEPTOMAIL_FROM_NAME: z.preprocess(emptyToUndefined, z.string().max(80).default('Tredeva Puja')),
    /** Region endpoint of your ZeptoMail account (.in, .com or .eu). */
    ZEPTOMAIL_API_URL: z.preprocess(
      emptyToUndefined,
      z.url({ protocol: /^https$/ }).default('https://api.zeptomail.in/v1.1/email'),
    ),
    /**
     * The hourly reconciliation job. Default: on in staging/prod, off in dev (the in-process queue would otherwise run it
     * against the dev gateway every hour). Set true to try it locally.
     */
    RECONCILIATION_ENABLED: z.preprocess(emptyToUndefined, booleanString.optional()),
    /**
     * Dev/staging escape hatch. While a pricing_config or refund_policy row is still a placeholder, APP_ENV=prod
     * refuses paid bookings (503 CONFIG_PLACEHOLDER) unless this is true. Outside prod the default is true.
     */
    BOOKING_PRICING_ALLOW_PLACEHOLDER: z.preprocess(emptyToUndefined, booleanString.optional()),

    /**
     * Phase 11 mobile push. Expo push tokens (`ExponentPushToken[...]`) go through Expo's push service, which needs no
     * credentials unless "enhanced security" is on for the project (then set EXPO_ACCESS_TOKEN). Off by default so dev
     * never calls out. Raw FCM tokens always go through firebase-admin.
     */
    EXPO_PUSH_ENABLED: z.preprocess(emptyToUndefined, booleanString.default(false)),
    EXPO_ACCESS_TOKEN: optionalString,
    /**
     * Phase 12b: WhatsApp Business Cloud API as a notification channel. OFF by default. When on, a user who opted in
     * (PUT /me/whatsapp) gets the notification templates listed in WHATSAPP_TEMPLATES as Meta-approved template
     * messages, with push / email as the fallback. Needs a Meta WhatsApp Business account (UNVERIFIED without one).
     */
    WHATSAPP_ENABLED: z.preprocess(emptyToUndefined, booleanString.default(false)),
    /** Permanent system-user token of the WhatsApp Business account (secret). */
    WHATSAPP_ACCESS_TOKEN: optionalString,
    WHATSAPP_PHONE_NUMBER_ID: optionalString,
    /** Meta app secret: HMAC key of the webhook's X-Hub-Signature-256 (secret). */
    WHATSAPP_APP_SECRET: optionalString,
    /** Any string you choose; enter the same in Meta's webhook setup (GET handshake). */
    WHATSAPP_VERIFY_TOKEN: optionalString,
    WHATSAPP_API_VERSION: z.preprocess(emptyToUndefined, z.string().regex(/^v\d+\.\d+$/).default('v21.0')),
    /** JSON map of notification template -> approved WhatsApp template; see whatsapp/template-map.ts. */
    WHATSAPP_TEMPLATES: optionalString,
    /**
     * Minimum supported mobile app version per platform (`x.y.z`), served by GET /meta so an old build can force an
     * update after a breaking API change. Unset = no gate. Store URLs are shown on the update screen.
     */
    MIN_APP_VERSION_ANDROID: z.preprocess(emptyToUndefined, z.string().regex(/^\d+\.\d+\.\d+$/).optional()),
    MIN_APP_VERSION_IOS: z.preprocess(emptyToUndefined, z.string().regex(/^\d+\.\d+\.\d+$/).optional()),
    APP_STORE_URL_ANDROID: optionalString,
    APP_STORE_URL_IOS: optionalString,

    /**
     * Background jobs (docs/PHASE5_CONTRACT.md, decisions 8-10). true: this process also runs the queue worker and
     * the outbox drainer (the default, fine for one API replica). false: it only enqueues; run
     * `node dist/workers/main.js` (WORKERS_ENABLED=true) as a separate process to do the work.
     */
    WORKERS_ENABLED: z.preprocess(emptyToUndefined, booleanString.default(true)),
    /**
     * Phase 6a dispatch: false = a confirmed booking is NOT offered to pandits automatically (admins assign by hand, as in
     * Phase 5). Default true.
     */
    DISPATCH_ENABLED: z.preprocess(emptyToUndefined, booleanString.default(true)),
    /** Jobs one worker process runs in parallel. */
    QUEUE_CONCURRENCY: z.coerce.number().int().min(1).max(50).default(5),
    /** How often the outbox drainer polls for due rows. */
    OUTBOX_POLL_INTERVAL_MS: z.coerce.number().int().min(250).max(60_000).default(5000),

    /** Slice 6b realtime (docs/PHASE6_CONTRACT.md). All optional: defaults to CORS_ORIGINS / haversine ETA / no calls. */
    SOCKET_CORS_ORIGINS: csv,
    /**
     * Phase 12 socket split (docs/runbooks/socket-split.md). all (default): this process serves Socket.IO and emits.
     * realtime: this process serves Socket.IO (route /socket.io to it). api: emit only, no socket server; the sockets live
     * on `realtime` processes and emits cross over Redis, so it needs REDIS_URL.
     */
    SOCKET_ROLE: z.enum(['all', 'realtime', 'api']).default('all'),
    /**
     * Milliseconds to keep answering traffic after SIGTERM while /health/ready already reports 503 (draining), so a load
     * balancer stops sending new requests before the listener closes. 0 = close at once (the single-VM default).
     */
    SHUTDOWN_DRAIN_MS: z.coerce.number().int().min(0).max(60_000).default(0),
    /** How often a booking's route ETA may be refreshed from AWS Routes (haversine runs on every ping). */
    TRACKING_ETA_REFRESH_SECONDS: z.coerce.number().int().min(30).max(900).default(150),
    /** LiveKit (in-app voice calls). Without all three, POST .../call/token answers 503 CALLS_NOT_CONFIGURED. */
    LIVEKIT_URL: urlWithProtocol(['wss:', 'ws:', 'https:', 'http:'], 'LiveKit server URL'),
    LIVEKIT_API_KEY: optionalString,
    /** Server only: signs the call access tokens (HS256). Never sent to a client. */
    LIVEKIT_API_SECRET: optionalString,
    /**
     * Slice 8a live video (docs/PHASE8_CONTRACT.md). The API key (and its secret) that LiveKit signs webhooks with, default the API
     * key pair above. All optional.
     */
    LIVEKIT_WEBHOOK_KEY: optionalString,
    LIVEKIT_WEBHOOK_SECRET: optionalString,
    /**
     * Recording is OFF unless `true`. It needs LiveKit, the R2 credentials above and `R2_RECORDINGS_BUCKET`: a PRIVATE bucket,
     * never the public catalog bucket (there is no fallback to `R2_BUCKET`, and equal names are refused).
     */
    LIVE_RECORDING_ENABLED: z.preprocess(emptyToUndefined, booleanString.default(false)),
    /** Days a ready recording is kept before the retention job deletes it. */
    LIVE_RECORDING_RETENTION_DAYS: z.preprocess(
      emptyToUndefined,
      z.coerce.number().int().min(1).max(3650).default(90),
    ),
    R2_RECORDINGS_BUCKET: z.preprocess(
      emptyToUndefined,
      z
        .string()
        .regex(/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/, 'must be an R2 bucket name')
        .optional(),
    ),

    /**
     * Slice 8b recorded library (docs/PHASE8_CONTRACT.md, decisions 6-9). All optional: with none of them set the public list
     * still works (no poster URLs) and upload / playback answer 503 LIBRARY_NOT_CONFIGURED. Setting ANY of the three
     * LIBRARY_BUCKET / LIBRARY_CDN_BASE_URL / LIBRARY_SIGNING_SECRET makes all three (and the R2 credentials) required,
     * in every APP_ENV, so a half-configured library never boots silently.
     */
    LIBRARY_BUCKET: z.preprocess(
      emptyToUndefined,
      z
        .string()
        .regex(/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/, 'must be an R2 bucket name')
        .optional(),
    ),
    /** Origin of the Cloudflare Worker / custom domain that serves HLS, e.g. https://cdn.tredevapuja.com (no trailing path). */
    LIBRARY_CDN_BASE_URL: urlWithProtocol(['https:', 'http:'], 'library CDN base URL'),
    /** HMAC secret of the playback path token (same value as the Worker secret SIGNING_SECRET). Server only. */
    LIBRARY_SIGNING_SECRET: z.preprocess(
      emptyToUndefined,
      z.string().min(32, 'must be at least 32 characters (openssl rand -base64 48)').optional(),
    ),
    /**
     * Phase 12e: premium playback through Cloudflare Stream signed tokens (OFF unless LIBRARY_STREAM_ENABLED=true). Needs the
     * customer code of the Stream subdomain, the signing key id and its private key (base64 of the PEM Cloudflare returns).
     * A premium video is served from Stream only once an admin links a Stream uid to it; everything else keeps the R2 path.
     * NOTE: signed URLs are access control, not DRM. Real DRM (Widevine/FairPlay) is a separate Stream feature.
     */
    LIBRARY_STREAM_ENABLED: z.preprocess(emptyToUndefined, booleanString.default(false)),
    CF_STREAM_CUSTOMER_CODE: z.preprocess(
      emptyToUndefined,
      z.string().regex(/^[a-z0-9]{8,64}$/, 'the customer-<code> part of the Stream subdomain').optional(),
    ),
    CF_STREAM_KEY_ID: z.preprocess(
      emptyToUndefined,
      z.string().regex(/^[A-Za-z0-9_-]{8,128}$/, 'Stream signing key id').optional(),
    ),
    CF_STREAM_PRIVATE_KEY: z.preprocess(
      emptyToUndefined,
      z.string().regex(/^[A-Za-z0-9+/=]{200,6000}$/, 'must be base64 of the signing key PEM').optional(),
    ),
    /** Seconds a Stream token stays valid. Short on purpose: the player re-requests one before it expires. */
    LIBRARY_STREAM_TOKEN_TTL_SECONDS: z.preprocess(
      emptyToUndefined,
      z.coerce.number().int().min(60).max(14_400).default(3600),
    ),
    /** Account id + API token, used only to lock a video to signed URLs and to your domains when it is linked. */
    CF_STREAM_ACCOUNT_ID: z.preprocess(
      emptyToUndefined,
      z.string().regex(/^[a-f0-9]{32}$/, 'Cloudflare account id').optional(),
    ),
    CF_STREAM_API_TOKEN: optionalString,
    /** Hostnames allowed to embed a Stream video (the video's `allowedOrigins`), e.g. tredevapuja.com,www.tredevapuja.com. */
    CF_STREAM_ALLOWED_ORIGINS: csv,

    /**
     * Phase 12d: Exotel masked PSTN calls, an alternative to the LiveKit in-app call (OFF unless EXOTEL_ENABLED=true).
     * EXOTEL_CALLER_ID is the ExoPhone both parties see. The status callback URL carries EXOTEL_WEBHOOK_TOKEN. UNVERIFIED
     * against a real Exotel account.
     */
    EXOTEL_ENABLED: z.preprocess(emptyToUndefined, booleanString.default(false)),
    EXOTEL_ACCOUNT_SID: optionalString,
    EXOTEL_API_KEY: optionalString,
    EXOTEL_API_TOKEN: optionalString,
    /** API host, e.g. api.exotel.com (Singapore) or api.in.exotel.com (Mumbai). */
    EXOTEL_SUBDOMAIN: z.preprocess(
      emptyToUndefined,
      z.string().regex(/^[a-z0-9.-]+\.exotel\.com$/, 'an exotel.com host').default('api.exotel.com'),
    ),
    EXOTEL_CALLER_ID: z.preprocess(emptyToUndefined, z.string().regex(/^\+?[0-9]{8,15}$/).optional()),
    EXOTEL_WEBHOOK_TOKEN: z.preprocess(
      emptyToUndefined,
      z.string().min(24, 'at least 24 characters (openssl rand -hex 24)').max(200).optional(),
    ),
    /** Public https URL of POST /webhooks/exotel/call-status, WITHOUT the token (it is appended). */
    EXOTEL_STATUS_CALLBACK_URL: urlWithProtocol(['https:'], 'Exotel status callback URL'),
    /**
     * Phase 9e samagri kit QR (docs/PHASE9_CONTRACT.md). Base64-wrapped PEM (PKCS8 private, SPKI public, Ed25519); generate with
     * `npx tsx scripts/generate-kit-keypair.ts`. Both optional: without the private key issuing units answers 503
     * KIT_SIGNING_NOT_CONFIGURED; verification works with the public key alone (or derives it from the private key).
     */
    KIT_SIGNING_PRIVATE_KEY: z.preprocess(
      emptyToUndefined,
      z.string().regex(/^[A-Za-z0-9+/=]{80,2000}$/, 'must be base64 of a PKCS8 PEM').optional(),
    ),
    KIT_SIGNING_PUBLIC_KEY: z.preprocess(
      emptyToUndefined,
      z.string().regex(/^[A-Za-z0-9+/=]{80,2000}$/, 'must be base64 of an SPKI PEM').optional(),
    ),
    /** Lifetime of a premium playback token; the player asks for a new one on 403. */
    LIBRARY_PLAYBACK_TTL_SECONDS: z.preprocess(
      emptyToUndefined,
      z.coerce.number().int().min(60).max(86_400).default(14_400),
    ),
    /** Largest source video an admin may upload (MB). R2 takes one PUT up to ~5 GB. */
    LIBRARY_MAX_SOURCE_MB: z.preprocess(
      emptyToUndefined,
      z.coerce.number().int().min(1).max(4800).default(4096),
    ),

    RATE_LIMIT_TTL_SECONDS: z.coerce.number().int().min(1).default(60),
    RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(120),
    /** Per-IP per-minute cap on POST /auth/session (stricter than RATE_LIMIT_MAX). */
    AUTH_RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(10),
    /** Per-IP per-minute cap on payment-creating/verifying routes (POST /bookings/:id/pay, POST /payments/verify). Webhooks are exempt. */
    PAYMENTS_RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(20),

    METRICS_TOKEN: optionalString,
  })
  .superRefine((env, ctx) => {
    if (env.WHATSAPP_ENABLED) {
      for (const key of ['WHATSAPP_ACCESS_TOKEN', 'WHATSAPP_PHONE_NUMBER_ID', 'WHATSAPP_APP_SECRET', 'WHATSAPP_VERIFY_TOKEN'] as const) {
        if (env[key] === undefined) {
          ctx.addIssue({ code: 'custom', path: [key], message: 'required when WHATSAPP_ENABLED=true' });
        }
      }
      try {
        parseWhatsappTemplateMap(env.WHATSAPP_TEMPLATES);
      } catch (e) {
        ctx.addIssue({
          code: 'custom',
          path: ['WHATSAPP_TEMPLATES'],
          message: e instanceof Error ? e.message : 'invalid',
        });
      }
    }
    if (env.SOCKET_ROLE === 'api' && env.REDIS_URL === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['REDIS_URL'],
        message: 'required when SOCKET_ROLE=api (emits reach the realtime processes through Redis)',
      });
    }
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
    if (
      env.PAYMENTS_PROVIDER === 'fake' &&
      (env.APP_ENV !== 'dev' || env.NODE_ENV === 'production')
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['PAYMENTS_PROVIDER'],
        message:
          'the fake payment provider has no money behind it and is only allowed with APP_ENV=dev and NODE_ENV!=production',
      });
    }
    if (
      env.PAYOUTS_PROVIDER === 'fake' &&
      (env.APP_ENV !== 'dev' || env.NODE_ENV === 'production')
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['PAYOUTS_PROVIDER'],
        message:
          'the fake payout provider has no money behind it and is only allowed with APP_ENV=dev and NODE_ENV!=production',
      });
    }
    // Phase 9b: staging/prod with razorpay payouts must have the keys and the debit account (like Phase 5).
    if (env.APP_ENV !== 'dev' && env.PAYOUTS_PROVIDER === 'razorpay') {
      for (const key of ['RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET', 'RAZORPAYX_ACCOUNT_NUMBER'] as const) {
        if (env[key] === undefined) {
          ctx.addIssue({
            code: 'custom',
            path: [key],
            message: 'required when PAYOUTS_PROVIDER=razorpay outside dev (pandit payouts)',
          });
        }
      }
    }
    if (env.R2_RECORDINGS_BUCKET !== undefined && env.R2_RECORDINGS_BUCKET === env.R2_BUCKET) {
      ctx.addIssue({
        code: 'custom',
        path: ['R2_RECORDINGS_BUCKET'],
        message:
          'recordings must live in a PRIVATE bucket: R2_RECORDINGS_BUCKET must not be the public catalog bucket (R2_BUCKET)',
      });
    }
    if (env.LIBRARY_STREAM_ENABLED) {
      for (const key of ['CF_STREAM_CUSTOMER_CODE', 'CF_STREAM_KEY_ID', 'CF_STREAM_PRIVATE_KEY'] as const) {
        if (env[key] === undefined) {
          ctx.addIssue({
            code: 'custom',
            path: [key],
            message: 'required when LIBRARY_STREAM_ENABLED=true (Cloudflare Stream signed playback)',
          });
        }
      }
    }
    if (env.EXOTEL_ENABLED) {
      for (const key of [
        'EXOTEL_ACCOUNT_SID',
        'EXOTEL_API_KEY',
        'EXOTEL_API_TOKEN',
        'EXOTEL_CALLER_ID',
        'EXOTEL_WEBHOOK_TOKEN',
        'EXOTEL_STATUS_CALLBACK_URL',
      ] as const) {
        if (env[key] === undefined) {
          ctx.addIssue({
            code: 'custom',
            path: [key],
            message: 'required when EXOTEL_ENABLED=true (masked calls)',
          });
        }
      }
    }
    // Slice 8b: the library is all-or-nothing (in every APP_ENV).
    if (
      env.LIBRARY_BUCKET !== undefined ||
      env.LIBRARY_CDN_BASE_URL !== undefined ||
      env.LIBRARY_SIGNING_SECRET !== undefined
    ) {
      for (const key of [
        'LIBRARY_BUCKET',
        'LIBRARY_CDN_BASE_URL',
        'LIBRARY_SIGNING_SECRET',
        'R2_ACCOUNT_ID',
        'R2_ACCESS_KEY_ID',
        'R2_SECRET_ACCESS_KEY',
      ] as const) {
        if (env[key] === undefined) {
          ctx.addIssue({
            code: 'custom',
            path: [key],
            message:
              'required once any of LIBRARY_BUCKET, LIBRARY_CDN_BASE_URL, LIBRARY_SIGNING_SECRET is set (the recorded library)',
          });
        }
      }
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
      ['RAZORPAY_KEY_ID', 'required when APP_ENV is staging or prod (payments)'],
      ['RAZORPAY_KEY_SECRET', 'required when APP_ENV is staging or prod (payments; server only)'],
      ['RAZORPAY_WEBHOOK_SECRET', 'required when APP_ENV is staging or prod (payment webhooks)'],
      ['ZEPTOMAIL_TOKEN', 'required when APP_ENV is staging or prod (invoice and refund emails)'],
      [
        'ZEPTOMAIL_FROM_ADDRESS',
        'required when APP_ENV is staging or prod (a sender verified in ZeptoMail)',
      ],
    ];
    for (const [key, message] of required) {
      const value = env[key];
      if (value === undefined || (Array.isArray(value) && value.length === 0)) {
        ctx.addIssue({ code: 'custom', path: [key], message });
      }
    }
    if (env.LIVE_RECORDING_ENABLED) {
      for (const key of [
        'R2_RECORDINGS_BUCKET',
        'LIVEKIT_URL',
        'LIVEKIT_API_KEY',
        'LIVEKIT_API_SECRET',
      ] as const) {
        if (env[key] === undefined) {
          ctx.addIssue({
            code: 'custom',
            path: [key],
            message: 'required when LIVE_RECORDING_ENABLED=true on staging or prod (private recordings bucket + LiveKit)',
          });
        }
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
