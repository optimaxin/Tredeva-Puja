import { z } from 'zod';

/**
 * A Razorpay webhook carries far more than we need, including the payer's email, phone, UPI id and card summary.
 * We keep only the fields processing and support need; everything else is dropped BEFORE it is stored
 * (data minimisation: no card data, no contact details in `payment_webhook_events.payload`).
 */
const entityWrap = (keys: readonly string[]) =>
  z
    .object({ entity: z.record(z.string(), z.unknown()).optional() })
    .transform((w) => pick(w.entity, keys));

const PAYMENT_KEYS = [
  'id',
  'order_id',
  'status',
  'amount',
  'currency',
  'method',
  'captured',
  'error_code',
  'error_description',
  'created_at',
] as const;
const REFUND_KEYS = ['id', 'payment_id', 'amount', 'currency', 'status', 'created_at'] as const;
const ORDER_KEYS = ['id', 'amount', 'amount_paid', 'currency', 'status', 'receipt'] as const;
// Phase 7 (Route): transfers and linked-account events. No notes, no contact details: only ids, amounts and states.
const TRANSFER_KEYS = [
  'id',
  'source',
  'recipient',
  'amount',
  'currency',
  'amount_reversed',
  'status',
  'settlement_status',
] as const;
const MERCHANT_PRODUCT_KEYS = ['id', 'merchant_id', 'activation_status'] as const;
const ACCOUNT_KEYS = ['id', 'status'] as const;
// Phase 8c (Razorpay Subscriptions): the subscription entity, scalars only (no notes, no customer or contact details).
const SUBSCRIPTION_KEYS = [
  'id',
  'plan_id',
  'status',
  'current_start',
  'current_end',
  'charge_at',
  'start_at',
  'end_at',
  'ended_at',
  'expire_by',
  'total_count',
  'paid_count',
  'remaining_count',
  'has_scheduled_changes',
] as const;

// Phase 9b (RazorpayX payouts): the payout entity, scalars only (no notes, no fund account or contact details).
const PAYOUT_KEYS = [
  'id',
  'status',
  'amount',
  'currency',
  'reference_id',
  'utr',
  'mode',
  'fund_account_id',
  'created_at',
] as const;

/** Payout entity: scalar keys plus `status_details.description` flattened (trimmed) as `failure_reason`. */
const payoutWrap = z
  .object({ entity: z.record(z.string(), z.unknown()).optional() })
  .transform((w) => {
    const base = pick(w.entity, PAYOUT_KEYS);
    if (!base || !w.entity) return base;
    const d = w.entity['status_details'];
    if (typeof d === 'object' && d !== null) {
      const desc = (d as Record<string, unknown>)['description'];
      if (typeof desc === 'string') base['failure_reason'] = desc.slice(0, 200);
    }
    return base;
  });

/** Transfer entity: scalar keys, `error` flattened, and our own `notes.reference` (a short TC-/TB- code) kept for matching. */
const transferWrap = z
  .object({ entity: z.record(z.string(), z.unknown()).optional() })
  .transform((w) => {
    const base = pick(w.entity, TRANSFER_KEYS);
    if (!base || !w.entity) return base;
    const err = w.entity['error'];
    if (typeof err === 'object' && err !== null) {
      const e = err as Record<string, unknown>;
      if (typeof e['code'] === 'string') base['error_code'] = e['code'].slice(0, 80);
      if (typeof e['description'] === 'string')
        base['error_description'] = e['description'].slice(0, 200);
    }
    const notes = w.entity['notes'];
    if (typeof notes === 'object' && notes !== null) {
      const ref = (notes as Record<string, unknown>)['reference'];
      if (typeof ref === 'string' && /^[A-Z]{2}-[A-Z0-9]{6}$/.test(ref))
        base['note_reference'] = ref;
    }
    return base;
  });

function pick(
  entity: Record<string, unknown> | undefined,
  keys: readonly string[],
): Record<string, string | number | boolean | null> | undefined {
  if (!entity) return undefined;
  const out: Record<string, string | number | boolean | null> = {};
  for (const k of keys) {
    const v = entity[k];
    if (v === null || ['string', 'number', 'boolean'].includes(typeof v)) {
      out[k] = v as string | number | boolean | null;
    }
  }
  return out;
}

export const webhookEnvelopeSchema = z.object({
  event: z.string().min(1).max(80),
  created_at: z.number().optional(),
  payload: z
    .object({
      payment: entityWrap(PAYMENT_KEYS).optional(),
      refund: entityWrap(REFUND_KEYS).optional(),
      order: entityWrap(ORDER_KEYS).optional(),
      transfer: transferWrap.optional(),
      merchant_product: entityWrap(MERCHANT_PRODUCT_KEYS).optional(),
      account: entityWrap(ACCOUNT_KEYS).optional(),
      subscription: entityWrap(SUBSCRIPTION_KEYS).optional(),
      payout: payoutWrap.optional(),
    })
    .optional(),
});

/** The stored (minimised) shape. */
export interface StoredWebhook {
  event: string;
  createdAt?: number;
  payment?: Record<string, string | number | boolean | null>;
  refund?: Record<string, string | number | boolean | null>;
  order?: Record<string, string | number | boolean | null>;
  transfer?: Record<string, string | number | boolean | null>;
  merchantProduct?: Record<string, string | number | boolean | null>;
  account?: Record<string, string | number | boolean | null>;
  subscription?: Record<string, string | number | boolean | null>;
  payout?: Record<string, string | number | boolean | null>;
}

/** Parses the raw (already signature-verified) body. Null when it is not a Razorpay event envelope. */
export function parseWebhookBody(raw: Buffer): StoredWebhook | null {
  let json: unknown;
  try {
    json = JSON.parse(raw.toString('utf8'));
  } catch {
    return null;
  }
  const parsed = webhookEnvelopeSchema.safeParse(json);
  if (!parsed.success) return null;
  const { event, created_at, payload } = parsed.data;
  return {
    event,
    ...(created_at !== undefined ? { createdAt: created_at } : {}),
    ...(payload?.payment ? { payment: payload.payment } : {}),
    ...(payload?.refund ? { refund: payload.refund } : {}),
    ...(payload?.order ? { order: payload.order } : {}),
    ...(payload?.transfer ? { transfer: payload.transfer } : {}),
    ...(payload?.merchant_product ? { merchantProduct: payload.merchant_product } : {}),
    ...(payload?.account ? { account: payload.account } : {}),
    ...(payload?.subscription ? { subscription: payload.subscription } : {}),
    ...(payload?.payout ? { payout: payload.payout } : {}),
  };
}
