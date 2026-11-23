import createClient, { type Middleware } from "openapi-fetch";
import { getCurrentIdToken } from "@/lib/firebase/client";
import type { paths } from "./schema";

/** Browser-facing base URL of the backend API (no trailing slash). Paths include /api/v1. */
export function getApiBaseUrl(
  value: string | undefined = process.env.NEXT_PUBLIC_API_URL,
): string {
  return (value?.trim() || "http://localhost:4000").replace(/\/+$/, "");
}

export function newRequestId(): string {
  return (
    globalThis.crypto?.randomUUID?.() ??
    `${Date.now()}-${Math.random().toString(16).slice(2)}`
  );
}

export interface AuthMiddlewareOptions {
  getToken?: () => Promise<string | null>;
  requestId?: () => string;
}

/** Adds X-Request-Id always, and Authorization: Bearer <Firebase ID token> when signed in. */
export function createAuthMiddleware({
  getToken = () => getCurrentIdToken(),
  requestId = newRequestId,
}: AuthMiddlewareOptions = {}): Middleware {
  return {
    async onRequest({ request }) {
      if (!request.headers.has("X-Request-Id")) {
        request.headers.set("X-Request-Id", requestId());
      }
      const token = await getToken();
      if (token) request.headers.set("Authorization", `Bearer ${token}`);
      return request;
    },
  };
}

export function createApiClient(
  options: AuthMiddlewareOptions & { baseUrl?: string } = {},
) {
  const { baseUrl = getApiBaseUrl(), ...middlewareOptions } = options;
  const client = createClient<paths>({ baseUrl });
  client.use(createAuthMiddleware(middlewareOptions));
  return client;
}

/** Shared client for app code. Example: `const { data } = await api.GET("/api/v1/meta")`. */
export const api = createApiClient();
