/**
 * The applicant's access token lives only in this browser's localStorage. It is the one thing
 * that lets them resume, upload, submit and check status without an account, so it is never put
 * in a URL, a cookie or a log. Every read/write is wrapped: private windows and blocked storage
 * must not break the form (the user is told to save the code instead).
 */
export const HIRING_STORAGE_KEY = "tredeva.hiring.v1";

export interface StoredHiring {
  id: string;
  referenceCode: string;
  accessToken: string;
}

function isStored(value: unknown): value is StoredHiring {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.id === "string" &&
    typeof v.referenceCode === "string" &&
    typeof v.accessToken === "string" &&
    v.accessToken.length > 0
  );
}

/** Where the token is kept in a browser that blocks storage: this tab only. */
let memory: StoredHiring | null = null;

export function loadStoredHiring(
  storage: Pick<Storage, "getItem"> | null = safeStorage(),
): StoredHiring | null {
  try {
    const raw = storage?.getItem(HIRING_STORAGE_KEY);
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      if (isStored(parsed)) return parsed;
    }
  } catch {
    // Corrupt value or blocked storage: fall through to the in-memory copy.
  }
  return memory;
}

/** Returns true when the token was written to localStorage (false: only kept for this tab). */
export function saveStoredHiring(
  value: StoredHiring,
  storage: Pick<Storage, "setItem"> | null = safeStorage(),
): boolean {
  memory = value;
  try {
    if (!storage) return false;
    storage.setItem(HIRING_STORAGE_KEY, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function clearStoredHiring(
  storage: Pick<Storage, "removeItem"> | null = safeStorage(),
): void {
  memory = null;
  try {
    storage?.removeItem(HIRING_STORAGE_KEY);
  } catch {
    // ignore
  }
}

function safeStorage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** Test helper. */
export function resetHiringMemoryForTests(): void {
  memory = null;
}
