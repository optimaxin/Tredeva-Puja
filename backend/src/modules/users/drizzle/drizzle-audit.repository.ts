import { Injectable } from '@nestjs/common';
import { DbService } from '../../../db/db.module.js';
import { adminAuditLog } from '../../../db/schema/admin-audit-log.js';
import type { AuditRepository } from '../repositories/audit.repository.js';
import type { AuditEntry } from '../repositories/records.js';

@Injectable()
export class DrizzleAuditRepository implements AuditRepository {
  constructor(private readonly dbService: DbService) {}

  async insert(entry: AuditEntry): Promise<void> {
    await this.dbService.client.insert(adminAuditLog).values(entry);
  }
}
