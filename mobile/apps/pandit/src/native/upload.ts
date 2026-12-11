import { parseErrorResponse } from "@tredeva/shared";
import { appConfig, getFirebaseAuth } from "@tredeva/app-kit";
import type { DocumentKind, DocumentSummary } from "../api";

/**
 * Raw-body document upload (PUT /pandit/application/documents/:kind, same wire format as the web uploader). The shared
 * JSON sender cannot carry a binary body, so this signs the request itself with the Firebase ID token.
 * Errors are the same ApiError the sender throws (code -> identityErrors.<CODE>).
 */
export async function uploadApplicationDocument(kind: DocumentKind, fileUri: string, mimeType: string, replaceId?: string): Promise<DocumentSummary> {
  const auth = appConfig.firebase ? getFirebaseAuth(appConfig.firebase) : null;
  const token = auth?.currentUser ? await auth.currentUser.getIdToken() : null;
  const blob = await (await fetch(fileUri)).blob();
  const url = `${appConfig.apiUrl.replace(/\/+$/, "")}/api/v1/pandit/application/documents/${encodeURIComponent(kind)}${replaceId ? `?replace=${encodeURIComponent(replaceId)}` : ""}`;
  const response = await fetch(url, {
    method: "PUT",
    headers: { Accept: "application/json", "Content-Type": mimeType, "X-Client-App": "pandit", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: blob,
  });
  if (!response.ok) throw await parseErrorResponse(response);
  return (await response.json()) as DocumentSummary;
}

/** Size of a local file, for the same 5 MB pre-check the web does. */
export async function fileSize(fileUri: string): Promise<number> {
  return (await (await fetch(fileUri)).blob()).size;
}
