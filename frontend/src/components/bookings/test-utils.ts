import type {
  AdminBookingDetail,
  AdminBookingSummary,
} from "@/lib/api/admin-bookings";
import type {
  BookingDetail,
  BookingSummary,
  CancelPreview,
  Quote,
  RefundPreview,
} from "@/lib/api/bookings";

/** A `refundPreview` as the backend sends it (a full refund of a ₹2,499 booking by default). */
export const refundPreview = (over: Partial<RefundPreview> = {}): RefundPreview => ({
  amountPaise: 249900,
  percentBps: 10000,
  rule: "before_assignment",
  capturedPaise: 249900,
  alreadyRefundedPaise: 0,
  requiresApproval: false,
  policyVersion: 1,
  ...over,
});

/** GET /bookings/:id/cancel-preview. */
export const cancelPreview = (
  over: Partial<RefundPreview> = {},
  canCancel = true,
): CancelPreview => ({ canCancel, refundPreview: refundPreview(over) });

export const quote = (over: Partial<Quote> = {}): Quote => ({
  currency: "INR",
  lines: [
    { code: "base", labelEn: "Base price", labelHi: "मूल कीमत", amountPaise: 200000 },
    { code: "urgency", labelEn: "Short notice", labelHi: "कम समय", amountPaise: 20000 },
    {
      code: "festival",
      labelEn: "Festival day",
      labelHi: "त्योहार का दिन",
      amountPaise: 29900,
    },
  ],
  totalPaise: 249900,
  taxablePaise: 211780,
  gstPaise: 38120,
  gstBps: 1800,
  configVersion: 1,
  flags: [],
  expiresAt: "2099-01-01T00:15:00.000Z",
  ...over,
});

export const summary = (over: Partial<BookingSummary> = {}): BookingSummary => ({
  id: "b1",
  code: "TP-7K3Q9X",
  status: "confirmed",
  pujaType: {
    slug: "ganesh-puja",
    nameEn: "Ganesh Puja",
    nameHi: "गणेश पूजा",
    imageUrl: null,
  },
  mode: "offline",
  scheduledFor: "2026-12-01T03:30:00.000Z",
  durationMinutes: 90,
  city: "Varanasi",
  totalPaise: 249900,
  createdAt: "2026-11-25T05:00:00.000Z",
  ...over,
});

export const detail = (over: Partial<BookingDetail> = {}): BookingDetail => ({
  ...summary(),
  address: {
    label: "Home",
    line1: "12 Temple Road",
    line2: null,
    city: "Varanasi",
    state: "Uttar Pradesh",
    pincode: "221001",
  },
  familyMember: null,
  sankalpName: "Asha Rao",
  gotra: "Kashyap",
  language: "hi",
  tier: "standard",
  notes: null,
  quote: quote(),
  payment: { status: "captured", method: "upi", capturedAt: "2026-11-25T05:10:00.000Z" },
  refunds: [],
  pandit: null,
  events: [
    {
      event: "create",
      fromStatus: null,
      toStatus: "created",
      at: "2026-11-25T05:00:00.000Z",
      reason: null,
    },
    {
      event: "pay",
      fromStatus: "payment_pending",
      toStatus: "confirmed",
      at: "2026-11-25T05:10:00.000Z",
      reason: null,
    },
  ],
  canCancel: true,
  invoiceAvailable: false,
  invoiceUrl: null,
  doorOtp: null,
  chatOpen: false,
  callAvailable: false,
  tracking: null,
  ...over,
});

const CUSTOMER_ID = "c5d1f0aa-1111-4222-8333-444455556666";

/** A row of GET /admin/bookings: ids and cancellation fields, no names. */
export const adminSummary = (
  over: Partial<AdminBookingSummary> = {},
): AdminBookingSummary => ({
  ...summary(),
  customerId: CUSTOMER_ID,
  panditId: null,
  cancelledBy: null,
  cancelReason: null,
  ...over,
});

/** GET /admin/bookings/:id: street address lines are "[hidden]", plus payments and the audit trail. */
export const adminDetail = (
  over: Partial<AdminBookingDetail> = {},
): AdminBookingDetail => {
  const base = detail();
  return {
    ...base,
    address: base.address
      ? { ...base.address, line1: "[hidden]", line2: "[hidden]" }
      : null,
    customerId: CUSTOMER_ID,
    panditId: null,
    cancelledBy: null,
    cancelReason: null,
    payments: [
      {
        id: "pay-row-1",
        provider: "fake",
        status: "captured",
        amountPaise: 249900,
        providerOrderId: "order_fake_1",
        providerPaymentId: "pay_fake_1",
        capturedAt: "2026-11-25T05:01:00.000Z",
      },
    ],
    adminEvents: [
      {
        event: "payment_captured",
        fromStatus: "payment_pending",
        toStatus: "confirmed",
        at: "2026-11-25T05:01:00.000Z",
        reason: null,
        actorRole: "system",
        actorUserId: null,
        meta: {},
      },
    ],
    ...over,
  };
};
