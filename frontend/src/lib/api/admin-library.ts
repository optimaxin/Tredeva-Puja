/**
 * Admin library API (`library.manage`, docs/PHASE8_CONTRACT.md "Endpoints > Library > Admin").
 * The API enforces; the UI only gates what it shows. Shapes: lib/library/types.ts (ASSUMED parts
 * flagged there).
 */
import type {
  AdminMarkerInput,
  AdminVideoDetail,
  AdminVideoFields,
  AdminVideoPage,
  UploadUrlAnswer,
  VideoStatus,
} from "@/lib/library/types";
import { createSender, enc, query, type ApiOptions } from "./send";

export function createAdminLibraryApi(options: ApiOptions = {}) {
  const send = createSender(options);
  const base = "/admin/library/videos";
  const one = (id: string) => `${base}/${enc(id)}`;
  return {
    list: (params: { status?: VideoStatus; q?: string; cursor?: string | null } = {}) =>
      send<AdminVideoPage>("GET", `${base}${query({ ...params, q: params.q?.trim() })}`),
    get: (id: string) => send<AdminVideoDetail>("GET", one(id)),
    create: (input: AdminVideoFields) =>
      send<AdminVideoDetail>("POST", base, { json: input }),
    update: (id: string, input: Partial<AdminVideoFields>) =>
      send<AdminVideoDetail>("PATCH", one(id), { json: input }),
    remove: (id: string) => send<void>("DELETE", one(id)),
    /** Presigned PUT to R2 (never proxied through the API). */
    uploadUrl: (id: string, input: { contentType: string; sizeBytes: number }) =>
      send<UploadUrlAnswer>("POST", `${one(id)}/upload-url`, { json: input }),
    confirmUpload: (id: string) =>
      send<AdminVideoDetail>("POST", `${one(id)}/confirm-upload`, { json: {} }),
    retryTranscode: (id: string) =>
      send<AdminVideoDetail>("POST", `${one(id)}/retry-transcode`, { json: {} }),
    /** Replaces the full marker set. */
    saveMarkers: (id: string, markers: AdminMarkerInput[]) =>
      send<AdminVideoDetail>("PUT", `${one(id)}/markers`, { json: { markers } }),
    /** The image is the request body (like the catalog images). */
    uploadPoster: (id: string, file: Blob) =>
      send<AdminVideoDetail>("POST", `${one(id)}/poster`, {
        raw: file,
        contentType: file.type,
      }),
    publish: (id: string) =>
      send<AdminVideoDetail>("POST", `${one(id)}/publish`, { json: {} }),
    unpublish: (id: string) =>
      send<AdminVideoDetail>("POST", `${one(id)}/unpublish`, { json: {} }),
  };
}
export type AdminLibraryApi = ReturnType<typeof createAdminLibraryApi>;
export const adminLibraryApi: AdminLibraryApi = createAdminLibraryApi();
