import { z } from 'zod';
import { LIVE_STATES } from '../../../db/schema/live-video.js';

export const idParamSchema = z.uuid();

export const tokenBodySchema = z.strictObject({ audioOnly: z.boolean().optional() });
/** The body may be omitted entirely (an empty POST): that is `{}`. */
export const tokenBodyInputSchema = z.preprocess((v) => v ?? {}, tokenBodySchema);
export type TokenBody = z.infer<typeof tokenBodySchema>;
/** `?audioOnly=true` is accepted too (the contract mentions both forms); the body wins when both are given. */
export const tokenQuerySchema = z.strictObject({ audioOnly: z.enum(['true', 'false']).optional() });
export type TokenQuery = z.infer<typeof tokenQuerySchema>;

export const networkCheckBodySchema = z.strictObject({
  downKbps: z.number().int().min(0).max(1_000_000),
  upKbps: z.number().int().min(0).max(1_000_000),
  rttMs: z.number().int().min(0).max(60_000),
});
export type NetworkCheckBody = z.infer<typeof networkCheckBodySchema>;

export const consentBodySchema = z.strictObject({ consent: z.boolean() });
export type ConsentBody = z.infer<typeof consentBodySchema>;

export const reasonBodySchema = z.strictObject({ reason: z.string().trim().min(1).max(500) });
export type ReasonBody = z.infer<typeof reasonBodySchema>;

export const adminListQuerySchema = z.strictObject({
  state: z.enum(LIVE_STATES).optional(),
  /** `YYYY-MM-DD`: the IST day of the booking's `scheduled_for`. */
  date: z.iso.date().optional(),
  cursor: z.string().max(400).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type AdminListQuery = z.infer<typeof adminListQuerySchema>;

// ----------------------------------------------------------------------------- responses (OpenAPI only)
export const liveViewSchema = z.object({
  state: z.enum(LIVE_STATES),
  opensAt: z.string(),
  closesAt: z.string(),
  canJoin: z.boolean(),
  room: z.string(),
  recording: z.object({
    customerConsent: z.boolean(),
    panditConsent: z.boolean(),
    state: z.string(),
    enabled: z.boolean(),
  }),
});
export const liveTokenSchema = z.object({
  url: z.string(),
  token: z.string(),
  room: z.string(),
  expiresAt: z.string(),
  audioOnly: z.boolean(),
});
export const networkCheckResultSchema = z.object({
  verdict: z.enum(['good', 'audio_only', 'poor']),
  recommendedMode: z.enum(['video', 'audio']),
});
export const recordingLinkSchema = z.object({ url: z.string(), expiresAt: z.string() });
