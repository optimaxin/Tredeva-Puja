import { ApiError, parseErrorResponse } from "./errors";

export type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export interface SenderOptions {
  /** Backend origin without a trailing slash. Paths are sent under /api/v1. */
  baseUrl: string;
  /** Firebase ID token for the signed-in user; `forceRefresh` is true on the retry after a 401. */
  getToken?: (forceRefresh: boolean) => Promise<string | null>;
  /** UUID source. React Native has no crypto.randomUUID: apps inject expo-crypto's. */
  newId?: () => string;
  fetch?: typeof fetch;
  /** Value for Accept-Language. */
  getLocale?: () => string | undefined;
  /** Sent as X-Client-App ("customer" | "pandit"). */
  appName?: string;
  timeoutMs?: number;
}

export interface CallOptions {
  /** Required by POST /bookings and POST /bookings/:id/pay; pass a stable key per user intent. */
  idempotencyKey?: string;
  headers?: Record<string, string>;
  signal?: AbortSignal;
}

export function fallbackUuid(): string {
  const g = globalThis.crypto as { randomUUID?: () => string } | undefined;
  if (g?.randomUUID) return g.randomUUID();
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
  });
}

export function query(params: Record<string, string | number | boolean | null | undefined>): string {
  const search = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== "") search.set(k, String(v));
  }
  const s = search.toString();
  return s ? `?${s}` : "";
}

export const enc = (v: string) => encodeURIComponent(v);

/**
 * One request helper for the whole app: /api/v1 prefix, X-Request-Id, Bearer token, the error envelope
 * parsed into ApiError, a single retry with a force-refreshed token on 401, and network failures
 * mapped to NETWORK_ERROR (status 0). Success bodies are returned unwrapped (the API has no data envelope).
 */
export function createSender(options: SenderOptions) {
  const baseUrl = options.baseUrl.replace(/\/+$/, "");
  const newId = options.newId ?? fallbackUuid;

  async function once(
    method: Method,
    path: string,
    body: unknown,
    call: CallOptions | undefined,
    forceRefresh: boolean,
  ): Promise<Response> {
    const headers: Record<string, string> = {
      Accept: "application/json",
      "X-Request-Id": newId(),
      ...call?.headers,
    };
    const locale = options.getLocale?.();
    if (locale) headers["Accept-Language"] = locale;
    if (options.appName) headers["X-Client-App"] = options.appName;
    if (call?.idempotencyKey) headers["Idempotency-Key"] = call.idempotencyKey;
    const token = options.getToken ? await options.getToken(forceRefresh) : null;
    if (token) headers.Authorization = `Bearer ${token}`;
    let payload: string | undefined;
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
      payload = JSON.stringify(body);
    }

    const controller = new AbortController();
    const timer = options.timeoutMs ? setTimeout(() => controller.abort(), options.timeoutMs) : undefined;
    call?.signal?.addEventListener("abort", () => controller.abort());
    try {
      return await (options.fetch ?? fetch)(`${baseUrl}/api/v1${path}`, {
        method,
        headers,
        body: payload,
        signal: controller.signal,
      });
    } catch (cause) {
      throw new ApiError({
        status: 0,
        code: "NETWORK_ERROR",
        message: cause instanceof Error ? cause.message : "Network error",
      });
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  return async function send<T>(method: Method, path: string, body?: unknown, call?: CallOptions): Promise<T> {
    let response = await once(method, path, body, call, false);
    if (response.status === 401 && options.getToken) {
      response = await once(method, path, body, call, true);
    }
    if (!response.ok) throw await parseErrorResponse(response);
    if (response.status === 204) return undefined as T;
    try {
      return (await response.json()) as T;
    } catch {
      throw new ApiError({
        status: response.status,
        code: "UNKNOWN",
        message: "Response was not valid JSON",
        requestId: response.headers.get("X-Request-Id") ?? undefined,
      });
    }
  };
}

export type Sender = ReturnType<typeof createSender>;
