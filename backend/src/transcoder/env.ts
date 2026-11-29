import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';

const empty = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v);
const req = (label: string) =>
  z.preprocess(empty, z.string({ error: `${label} is required` }).min(1));

/** The transcoder's own environment (it does not load the API's env schema: no Firebase, Razorpay, ...). */
export const transcoderEnvSchema = z.object({
  APP_ENV: z.enum(['dev', 'staging', 'prod']).default('dev'),
  DATABASE_URL: z.preprocess(
    empty,
    z
      .string({ error: 'DATABASE_URL is required' })
      .refine((v) => /^postgres(ql)?:\/\//.test(v), 'must be a Postgres connection string'),
  ),
  DB_SSL: z.preprocess(
    (v) => (typeof v === 'string' ? ['1', 'true', 'yes', 'on'].includes(v.toLowerCase()) : v),
    z.boolean().optional(),
  ),
  REDIS_URL: z.preprocess(
    empty,
    z
      .string({ error: 'REDIS_URL is required' })
      .refine((v) => /^rediss?:\/\//.test(v), 'must be a Redis connection string'),
  ),
  R2_ACCOUNT_ID: z.preprocess(
    empty,
    z
      .string({ error: 'R2_ACCOUNT_ID is required' })
      .regex(/^[a-f0-9]{32}$/i, 'must be the 32-character account id'),
  ),
  R2_ACCESS_KEY_ID: req('R2_ACCESS_KEY_ID'),
  R2_SECRET_ACCESS_KEY: req('R2_SECRET_ACCESS_KEY'),
  LIBRARY_BUCKET: z.preprocess(
    empty,
    z
      .string({ error: 'LIBRARY_BUCKET is required' })
      .regex(/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/, 'must be an R2 bucket name'),
  ),
  TRANSCODER_CONCURRENCY: z.coerce.number().int().min(1).max(4).default(1),
  TRANSCODER_TMP_DIR: z.preprocess(empty, z.string().default(join(tmpdir(), 'tredeva-transcode'))),
  FFMPEG_PATH: z.preprocess(empty, z.string().default('ffmpeg')),
  FFPROBE_PATH: z.preprocess(empty, z.string().default('ffprobe')),
  /** Per rendition. */
  TRANSCODER_FFMPEG_TIMEOUT_MINUTES: z.coerce.number().int().min(1).max(1440).default(240),
  /** Refuse longer sources (hours). */
  TRANSCODER_MAX_HOURS: z.coerce.number().min(0.1).max(24).default(6),
});
export type TranscoderEnv = z.infer<typeof transcoderEnvSchema>;

export class TranscoderEnvError extends Error {
  constructor(public readonly issues: string[]) {
    super(`Invalid transcoder environment:\n${issues.map((i) => `  - ${i}`).join('\n')}`);
  }
}

export function loadTranscoderEnv(
  raw: Record<string, string | undefined> = process.env,
): TranscoderEnv {
  const r = transcoderEnvSchema.safeParse(raw);
  if (r.success) return r.data;
  throw new TranscoderEnvError(
    r.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`),
  );
}
