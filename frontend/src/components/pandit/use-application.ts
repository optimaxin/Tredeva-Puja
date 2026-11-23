"use client";

import { useResource } from "@/components/account/use-resource";
import { isIdentityApiError } from "@/lib/api/identity";
import { panditApi, type PanditApplication } from "@/lib/api/pandit";

/** GET /pandit/application; a 404 APPLICATION_NOT_FOUND resolves to null ("start an application"). */
export function loadApplication(): Promise<PanditApplication | null> {
  return panditApi.getApplication().catch((error: unknown) => {
    if (isIdentityApiError(error) && error.code === "APPLICATION_NOT_FOUND") return null;
    throw error;
  });
}

export function useApplication() {
  // loadApplication is a module-level function, so it is already referentially stable.
  return useResource<PanditApplication | null>(loadApplication);
}
