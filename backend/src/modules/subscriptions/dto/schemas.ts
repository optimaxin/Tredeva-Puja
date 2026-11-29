import { z } from 'zod';
import { SUBSCRIPTION_STATUSES } from '../../../db/schema/subscriptions.js';

export const idParamSchema = z.uuid();

const planCode = z
  .string()
  .trim()
  .regex(/^[a-z][a-z0-9_]{2,39}$/, 'a plan code');
const providerId = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9_]{3,64}$/, 'not a gateway id');
const instant = z.iso.datetime({ offset: true }).transform((v) => new Date(v));

// ----------------------------------------------------------------------------- customer
export const createSubscriptionSchema = z.strictObject({ planCode });
export type CreateSubscriptionBody = z.infer<typeof createSubscriptionSchema>;

/** `atCycleEnd` defaults to true: the paid cycle keeps running and the subscription ends when it does. */
export const cancelSubscriptionSchema = z.strictObject({
  atCycleEnd: z.boolean().default(true),
});
export type CancelSubscriptionBody = z.infer<typeof cancelSubscriptionSchema>;

/** The browser callback of Razorpay Checkout in subscription mode. It is only a hint: state moves from webhooks / the gateway. */
export const verifySubscriptionSchema = z.strictObject({
  razorpayPaymentId: providerId,
  razorpaySubscriptionId: providerId.optional(),
  razorpaySignature: z.string().trim().min(1).max(200),
});
export type VerifySubscriptionBody = z.infer<typeof verifySubscriptionSchema>;

export const chargesQuerySchema = z.strictObject({
  cursor: z.string().max(400).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type ChargesQuery = z.infer<typeof chargesQuerySchema>;

// ----------------------------------------------------------------------------- admin
export const adminListQuerySchema = z.strictObject({
  status: z.enum(SUBSCRIPTION_STATUSES).optional(),
  userId: z.uuid().optional(),
  plan: planCode.optional(),
  cursor: z.string().max(400).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type AdminListQueryInput = z.infer<typeof adminListQuerySchema>;

export const adminCancelSchema = z.strictObject({
  atCycleEnd: z.boolean().default(true),
  reason: z.string().trim().min(3).max(300).optional(),
});
export type AdminCancelBody = z.infer<typeof adminCancelSchema>;

export const createGrantSchema = z.strictObject({
  userId: z.uuid(),
  until: instant,
  reason: z.string().trim().min(3).max(500),
});
export type CreateGrantBody = z.infer<typeof createGrantSchema>;

export const grantsQuerySchema = z.strictObject({
  userId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type GrantsQuery = z.infer<typeof grantsQuerySchema>;

// ----------------------------------------------------------------------------- dev only (fake provider)
export const fakeSimulateSchema = z.strictObject({
  subscriptionId: z.uuid(),
  event: z.enum(['activate', 'renew', 'pending', 'halt', 'cycle_end']),
});
export type FakeSimulateBody = z.infer<typeof fakeSimulateSchema>;
