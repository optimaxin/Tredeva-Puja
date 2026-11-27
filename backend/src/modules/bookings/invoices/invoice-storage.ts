import { Logger } from '@nestjs/common';
import {
  storageNotConfigured,
  storageUnavailable,
} from '../../pandits/storage/private-file-storage.js';

export const INVOICE_STORAGE = Symbol('INVOICE_STORAGE');

/** Private object storage for invoice PDFs. Nothing here is publicly readable; the API streams it to the owner. */
export interface InvoiceStorage {
  isConfigured(): boolean;
  put(key: string, body: Buffer): Promise<void>;
  /** Null when the object does not exist. */
  get(key: string): Promise<Buffer | null>;
}

export class NotConfiguredInvoiceStorage implements InvoiceStorage {
  isConfigured(): boolean {
    return false;
  }
  put(): Promise<void> {
    return Promise.reject(storageNotConfigured());
  }
  get(): Promise<Buffer | null> {
    return Promise.reject(storageNotConfigured());
  }
}

export class InMemoryInvoiceStorage implements InvoiceStorage {
  readonly objects = new Map<string, Buffer>();
  /** Fail the next `put` (to prove the invoice number is not consumed). */
  failNextPut = false;
  isConfigured(): boolean {
    return true;
  }
  put(key: string, body: Buffer): Promise<void> {
    if (this.failNextPut) {
      this.failNextPut = false;
      return Promise.reject(storageUnavailable());
    }
    this.objects.set(key, Buffer.from(body));
    return Promise.resolve();
  }
  get(key: string): Promise<Buffer | null> {
    const o = this.objects.get(key);
    return Promise.resolve(o ? Buffer.from(o) : null);
  }
}

const encodePath = (path: string): string => path.split('/').map(encodeURIComponent).join('/');

/** Supabase Storage REST with the service role key (same pattern as the KYC bucket). Never logs keys or object paths. */
export class SupabaseInvoiceStorage implements InvoiceStorage {
  private readonly logger = new Logger(SupabaseInvoiceStorage.name);
  private readonly base: string;

  constructor(
    baseUrl: string,
    private readonly serviceRoleKey: string,
    private readonly bucket: string,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly timeoutMs = 15_000,
  ) {
    this.base = `${baseUrl.replace(/\/+$/, '')}/storage/v1`;
  }

  isConfigured(): boolean {
    return true;
  }

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    return {
      Authorization: `Bearer ${this.serviceRoleKey}`,
      apikey: this.serviceRoleKey,
      ...extra,
    };
  }

  private async call(url: string, init: RequestInit, what: string): Promise<Response> {
    try {
      return await this.fetchImpl(url, { ...init, signal: AbortSignal.timeout(this.timeoutMs) });
    } catch {
      this.logger.error(`Invoice storage ${what} failed`);
      throw storageUnavailable();
    }
  }

  async put(key: string, body: Buffer): Promise<void> {
    const res = await this.call(
      `${this.base}/object/${this.bucket}/${encodePath(key)}`,
      {
        method: 'POST',
        // upsert: a retried job after a rolled-back number must be able to overwrite its own orphan.
        headers: this.headers({ 'Content-Type': 'application/pdf', 'x-upsert': 'true' }),
        body: new Uint8Array(body),
      },
      'upload',
    );
    if (!res.ok) {
      this.logger.error(`Invoice storage upload answered ${res.status}`);
      throw storageUnavailable();
    }
  }

  async get(key: string): Promise<Buffer | null> {
    const res = await this.call(
      `${this.base}/object/authenticated/${this.bucket}/${encodePath(key)}`,
      { method: 'GET', headers: this.headers() },
      'download',
    );
    if (res.status === 404 || res.status === 400) return null;
    if (!res.ok) {
      this.logger.error(`Invoice storage download answered ${res.status}`);
      throw storageUnavailable();
    }
    return Buffer.from(await res.arrayBuffer());
  }
}
