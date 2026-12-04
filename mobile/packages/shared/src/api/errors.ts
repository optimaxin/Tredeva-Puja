/**
 * Error contract of the backend: every non-2xx body is `{ error: { code, message, requestId, details? } }`.
 * Codes are open strings here: the web app keeps the full list, mobile maps known codes to copy through
 * message keys and falls back on the status-derived code.
 */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly requestId?: string;
  readonly details?: unknown;

  constructor(init: { status: number; code: string; message: string; requestId?: string; details?: unknown }) {
    super(init.message);
    this.name = "ApiError";
    this.status = init.status;
    this.code = init.code;
    this.requestId = init.requestId;
    this.details = init.details;
  }
}

export const isApiError = (e: unknown): e is ApiError => e instanceof ApiError;

export function codeFromStatus(status: number): string {
  if (status === 401) return "UNAUTHENTICATED";
  if (status === 403) return "FORBIDDEN";
  if (status === 404) return "NOT_FOUND";
  if (status === 429) return "RATE_LIMITED";
  if (status === 503) return "AUTH_NOT_CONFIGURED";
  if (status >= 500) return "SERVER_ERROR";
  return "UNKNOWN";
}

export async function parseErrorResponse(response: Response): Promise<ApiError> {
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    body = undefined;
  }
  const envelope =
    body && typeof body === "object" && "error" in body ? (body as { error?: unknown }).error : undefined;
  const headerId = response.headers.get("X-Request-Id") ?? undefined;
  if (envelope && typeof envelope === "object") {
    const e = envelope as Record<string, unknown>;
    return new ApiError({
      status: response.status,
      code: typeof e.code === "string" && e.code ? e.code : codeFromStatus(response.status),
      message: typeof e.message === "string" && e.message ? e.message : `HTTP ${response.status}`,
      requestId: typeof e.requestId === "string" ? e.requestId : headerId,
      details: e.details,
    });
  }
  return new ApiError({
    status: response.status,
    code: codeFromStatus(response.status),
    message: `HTTP ${response.status}`,
    requestId: headerId,
  });
}
