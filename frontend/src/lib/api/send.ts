/**
 * Shared request helper for the Phase 3 clients (pandit.ts, admin-pandits.ts). Same behaviour
 * as the identity client: auth middleware (X-Request-Id + Bearer token), no-store, the error
 * envelope parsed into IdentityApiError. Adds raw-body uploads and a query-string builder.
 */
import {
  createAuthMiddleware,
  getApiBaseUrl,
  type AuthMiddlewareOptions,
} from "./client";
import { IdentityApiError, parseErrorResponse } from "./identity";

export interface ApiOptions extends AuthMiddlewareOptions {
  baseUrl?: string;
  /** Injectable for tests. Defaults to the global fetch (resolved at call time). */
  fetch?: typeof fetch;
  /** Extra headers resolved per request (the public hiring client sends its access token). */
  headers?: () => Record<string, string>;
}

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export type RequestBody =
  { json: unknown } | { raw: Blob; contentType: string } | undefined;

export function createSender(options: ApiOptions = {}) {
  const {
    baseUrl = getApiBaseUrl(),
    fetch: fetchImpl,
    headers: extraHeaders,
    ...middlewareOptions
  } = options;
  const middleware = createAuthMiddleware(middlewareOptions);

  return async function send<T>(
    method: Method,
    path: string,
    body?: RequestBody,
    callHeaders?: Record<string, string>,
  ): Promise<T> {
    const headers: Record<string, string> = {
      Accept: "application/json",
      ...extraHeaders?.(),
      ...callHeaders,
    };
    let payload: BodyInit | undefined;
    if (body && "json" in body) {
      headers["Content-Type"] = "application/json";
      payload = JSON.stringify(body.json);
    } else if (body && "raw" in body) {
      headers["Content-Type"] = body.contentType;
      payload = body.raw;
    }
    let request = new Request(`${baseUrl}/api/v1${path}`, {
      method,
      headers,
      body: payload,
      cache: "no-store",
    });
    const decorated = await middleware.onRequest!({ request } as never);
    if (decorated instanceof Request) request = decorated;

    let response: Response;
    try {
      response = await (fetchImpl ?? fetch)(request);
    } catch (cause) {
      throw new IdentityApiError({
        status: 0,
        code: "NETWORK_ERROR",
        message: cause instanceof Error ? cause.message : "Network error",
      });
    }
    if (!response.ok) throw await parseErrorResponse(response);
    if (response.status === 204) return undefined as T;
    try {
      return (await response.json()) as T;
    } catch {
      throw new IdentityApiError({
        status: response.status,
        code: "UNKNOWN",
        message: "Response was not valid JSON",
        requestId: response.headers.get("X-Request-Id") ?? undefined,
      });
    }
  };
}

export const enc = (value: string) => encodeURIComponent(value);

/** `?a=1&b=2`, skipping undefined/empty values. Returns "" when nothing is set. */
export function query(
  params: Record<string, string | number | undefined | null>,
): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "")
      search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : "";
}

/**
 * GET a binary response (an invoice PDF) with the same auth middleware and error parsing as
 * `createSender`. Returns the body as a Blob.
 */
export function createBlobGetter(options: ApiOptions = {}) {
  const { baseUrl = getApiBaseUrl(), fetch: fetchImpl, ...middlewareOptions } = options;
  const middleware = createAuthMiddleware(middlewareOptions);
  return async function getBlob(path: string): Promise<Blob> {
    let request = new Request(`${baseUrl}/api/v1${path}`, {
      method: "GET",
      cache: "no-store",
    });
    const decorated = await middleware.onRequest!({ request } as never);
    if (decorated instanceof Request) request = decorated;
    let response: Response;
    try {
      response = await (fetchImpl ?? fetch)(request);
    } catch (cause) {
      throw new IdentityApiError({
        status: 0,
        code: "NETWORK_ERROR",
        message: cause instanceof Error ? cause.message : "Network error",
      });
    }
    if (!response.ok) throw await parseErrorResponse(response);
    return response.blob();
  };
}
