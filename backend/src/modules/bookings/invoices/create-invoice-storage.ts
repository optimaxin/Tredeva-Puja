import type { Env } from '../../../config/env.schema.js';
import {
  NotConfiguredInvoiceStorage,
  SupabaseInvoiceStorage,
  type InvoiceStorage,
} from './invoice-storage.js';

/** The private Supabase bucket when its credentials exist (same two variables as the KYC bucket), else "not configured". */
export function createInvoiceStorage(env: Env): InvoiceStorage {
  if (env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY) {
    return new SupabaseInvoiceStorage(
      env.SUPABASE_URL,
      env.SUPABASE_SERVICE_ROLE_KEY,
      env.INVOICE_BUCKET,
    );
  }
  return new NotConfiguredInvoiceStorage();
}
