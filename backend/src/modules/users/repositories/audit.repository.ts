import type { AuditEntry } from './records.js';

export const AUDIT_REPOSITORY = Symbol('AUDIT_REPOSITORY');

export interface AuditRepository {
  insert(entry: AuditEntry): Promise<void>;
}
