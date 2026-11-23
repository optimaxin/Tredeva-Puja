/**
 * Admin policies API (Phase 3 addendum, `policies.manage`). Policies are immutable: a change is
 * a new version, and pandits must acknowledge the latest version of each required kind.
 */
import { createSender, type ApiOptions } from "./send";

export const POLICY_KINDS = ["pandit_agreement", "code_of_conduct", "privacy"] as const;
export type PolicyKind = (typeof POLICY_KINDS)[number];

export interface AdminPolicy {
  id: string;
  kind: PolicyKind;
  version: number;
  titleEn: string;
  titleHi: string | null;
  bodyEn: string;
  bodyHi: string | null;
  required: boolean;
  effectiveAt?: string;
  createdAt: string;
}

export interface PolicyInput {
  kind: PolicyKind;
  titleEn: string;
  titleHi?: string;
  bodyEn: string;
  bodyHi?: string;
  required: boolean;
}

export function createAdminPoliciesApi(options: ApiOptions = {}) {
  const send = createSender(options);
  return {
    list: async () =>
      (await send<{ items: AdminPolicy[] }>("GET", "/admin/policies")).items,
    /** Creates version max(version for kind)+1. */
    create: (input: PolicyInput) =>
      send<AdminPolicy>("POST", "/admin/policies", { json: input }),
  };
}

export type AdminPoliciesApi = ReturnType<typeof createAdminPoliciesApi>;

export const adminPoliciesApi: AdminPoliciesApi = createAdminPoliciesApi();
