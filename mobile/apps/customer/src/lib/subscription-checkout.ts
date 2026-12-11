/**
 * Razorpay Checkout in subscription mode (react-native-razorpay accepts `subscription_id` in place of order id and
 * amount). Native module, development build only; UNVERIFIED on a device (same caveat as lib/razorpay.ts).
 */
import { CheckoutUnavailableError, interpretFailure } from "./razorpay";
import type { CheckoutPayment } from "./types-account";

export interface SubscriptionCheckoutOptions {
  key: string;
  subscription_id: string;
  name: string;
  description?: string;
  prefill?: { name?: string; email?: string; contact?: string };
  theme?: { color?: string };
}
export type SubscriptionCheckoutOutcome = { kind: "success"; payment: CheckoutPayment | null } | { kind: "closed"; failure: string | null };

interface NativeSub {
  open(options: SubscriptionCheckoutOptions): Promise<{ razorpay_payment_id?: string; razorpay_subscription_id?: string; razorpay_signature?: string }>;
}
type Loader = () => NativeSub | null;
const defaultLoader: Loader = () => {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require("react-native-razorpay") as { default?: NativeSub } & Partial<NativeSub>;
    const native = mod.default ?? (mod as NativeSub);
    return typeof native?.open === "function" ? native : null;
  } catch {
    return null;
  }
};

export async function openSubscriptionCheckout(options: SubscriptionCheckoutOptions, load: Loader = defaultLoader): Promise<SubscriptionCheckoutOutcome> {
  const native = load();
  if (!native) throw new CheckoutUnavailableError();
  try {
    const r = await native.open(options);
    return {
      kind: "success",
      payment: r?.razorpay_payment_id && r.razorpay_subscription_id && r.razorpay_signature
        ? { razorpayPaymentId: r.razorpay_payment_id, razorpaySubscriptionId: r.razorpay_subscription_id, razorpaySignature: r.razorpay_signature }
        : null,
    };
  } catch (error) {
    const { dismissed, description } = interpretFailure(error);
    return { kind: "closed", failure: dismissed ? null : description ?? "failed" };
  }
}
