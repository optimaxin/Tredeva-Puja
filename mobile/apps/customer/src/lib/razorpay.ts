/**
 * Thin adapter over react-native-razorpay (native module, needs a development build / EAS build: it is NOT available in
 * Expo Go). UNVERIFIED on a device. The module is required lazily so the JS bundle, Expo Go and web still load; when the
 * native module is missing, `openCheckout` rejects with CheckoutUnavailableError and the screen shows "payments not
 * available in this build".
 */
export interface RazorpaySuccess {
  razorpay_payment_id: string;
  razorpay_order_id: string;
  razorpay_signature: string;
}

export interface CheckoutOptions {
  key: string;
  amount: number;
  currency: string;
  order_id: string;
  name: string;
  description?: string;
  prefill?: { name?: string; email?: string; contact?: string };
  theme?: { color?: string };
}

export type CheckoutOutcome =
  | { kind: "success"; payment: RazorpaySuccess }
  /** The sheet closed without a payment; `failure` is the gateway's description when an attempt failed. */
  | { kind: "closed"; failure: string | null };

export class CheckoutUnavailableError extends Error {
  constructor() {
    super("Razorpay checkout is not available in this build");
    this.name = "CheckoutUnavailableError";
  }
}

/** The slice of react-native-razorpay we use (default export with `open`). */
export interface RazorpayNative {
  open(options: CheckoutOptions): Promise<RazorpaySuccess>;
}

type Loader = () => RazorpayNative | null;

const defaultLoader: Loader = () => {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require("react-native-razorpay") as { default?: RazorpayNative } & Partial<RazorpayNative>;
    const native = mod.default ?? (mod as RazorpayNative);
    return typeof native?.open === "function" ? native : null;
  } catch {
    return null;
  }
};

/** react-native-razorpay rejects with `{ code, description }`; code 0 is "user dismissed". */
export function interpretFailure(error: unknown): { dismissed: boolean; description: string | null } {
  const e = error as { code?: number | string; description?: string; error?: { description?: string; code?: string } } | undefined;
  const description = e?.description ?? e?.error?.description ?? null;
  const code = e?.code ?? e?.error?.code;
  const dismissed = code === 0 || code === "0" || code === 2 || code === "2" || /cancel|dismiss/i.test(description ?? "");
  return { dismissed, description };
}

export async function openCheckout(options: CheckoutOptions, load: Loader = defaultLoader): Promise<CheckoutOutcome> {
  const native = load();
  if (!native) throw new CheckoutUnavailableError();
  try {
    const payment = await native.open(options);
    return { kind: "success", payment };
  } catch (error) {
    const { dismissed, description } = interpretFailure(error);
    return { kind: "closed", failure: dismissed ? null : description ?? "failed" };
  }
}
