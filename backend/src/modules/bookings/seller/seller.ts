import type { Env } from '../../../config/env.schema.js';
import { canonicalState } from '../../../common/geo/india-states.js';
import type { SellerProfileRecord, SellerSnapshot } from '../repositories/records.js';

export type SellerSource = 'database' | 'env' | 'none';

export interface ResolvedSeller {
  seller: SellerSnapshot | null;
  source: SellerSource;
}

type SellerEnv = Pick<
  Env,
  'SELLER_LEGAL_NAME' | 'SELLER_GSTIN' | 'SELLER_ADDRESS' | 'SELLER_STATE'
>;

/** The four SELLER_* variables as a seller, only when ALL are set (a half-configured env is not a seller). */
export function sellerFromEnv(env: SellerEnv): SellerSnapshot | null {
  const { SELLER_LEGAL_NAME: legalName, SELLER_GSTIN: gstin } = env;
  const { SELLER_ADDRESS: address, SELLER_STATE: state } = env;
  if (!legalName || !gstin || !address || !state) return null;
  return { legalName, gstin, address, state: canonicalState(state) ?? state };
}

/**
 * Who is the seller of record: the admin-managed profile (DB) first, else the optional env fallback, else nobody.
 * Pure: the caller reads the profile row.
 */
export function resolveSeller(profile: SellerProfileRecord | null, env: SellerEnv): ResolvedSeller {
  if (profile) {
    const { legalName, gstin, address, state } = profile;
    return { seller: { legalName, gstin, address, state }, source: 'database' };
  }
  const fromEnv = sellerFromEnv(env);
  return fromEnv ? { seller: fromEnv, source: 'env' } : { seller: null, source: 'none' };
}
