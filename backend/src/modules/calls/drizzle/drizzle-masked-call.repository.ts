import { Injectable } from '@nestjs/common';
import { and, eq, gte, inArray, notInArray, or, type SQL } from 'drizzle-orm';
import { DbService } from '../../../db/db.module.js';
import { maskedCalls, type MaskedCallRow } from '../../../db/schema/masked-calls.js';
import {
  TERMINAL_STATUSES,
  type MaskedCallRecord,
  type MaskedCallRepository,
} from '../masked/masked-call.repository.js';

const toRecord = (r: MaskedCallRow): MaskedCallRecord => ({ ...r });

@Injectable()
export class DrizzleMaskedCallRepository implements MaskedCallRepository {
  constructor(private readonly dbService: DbService) {}

  async create(input: Parameters<MaskedCallRepository['create']>[0]): Promise<MaskedCallRecord> {
    const [row] = await this.dbService.client
      .insert(maskedCalls)
      .values({
        bookingId: input.bookingId,
        initiatorUserId: input.initiatorUserId,
        initiatorParty: input.initiatorParty,
        provider: input.provider,
        requestedAt: input.now,
        updatedAt: input.now,
      })
      .returning();
    return toRecord(row!);
  }

  async hasInFlight(bookingId: string, since: Date): Promise<boolean> {
    const rows = await this.dbService.client
      .select({ id: maskedCalls.id })
      .from(maskedCalls)
      .where(
        and(
          eq(maskedCalls.bookingId, bookingId),
          inArray(maskedCalls.status, ['requested', 'in_progress']),
          gte(maskedCalls.requestedAt, since),
        ),
      )
      .limit(1);
    return rows.length > 0;
  }

  async setProviderCallId(id: string, providerCallId: string, now: Date): Promise<void> {
    await this.dbService.client
      .update(maskedCalls)
      .set({ providerCallId, updatedAt: now })
      .where(eq(maskedCalls.id, id));
  }

  async markFailed(id: string, reason: string, now: Date): Promise<void> {
    await this.dbService.client
      .update(maskedCalls)
      .set({ status: 'failed', failureReason: reason, updatedAt: now, endedAt: now })
      .where(and(eq(maskedCalls.id, id), notInArray(maskedCalls.status, [...TERMINAL_STATUSES])));
  }

  async applyStatus(input: Parameters<MaskedCallRepository['applyStatus']>[0]): Promise<MaskedCallRecord | null> {
    const match: SQL[] = [];
    if (input.id) match.push(eq(maskedCalls.id, input.id));
    if (input.providerCallId) match.push(eq(maskedCalls.providerCallId, input.providerCallId));
    if (match.length === 0) return null;
    const terminal = TERMINAL_STATUSES.includes(input.status);
    const [row] = await this.dbService.client
      .update(maskedCalls)
      .set({
        status: input.status,
        updatedAt: input.now,
        ...(terminal ? { endedAt: input.now } : {}),
        ...(input.durationSeconds !== null ? { durationSeconds: input.durationSeconds } : {}),
        // Late callback for a call we already set up: remember the provider's id if we never got it.
        ...(input.providerCallId ? { providerCallId: input.providerCallId } : {}),
      })
      .where(and(or(...match), notInArray(maskedCalls.status, [...TERMINAL_STATUSES])))
      .returning();
    if (row) return toRecord(row);
    const [existing] = await this.dbService.client
      .select()
      .from(maskedCalls)
      .where(or(...match))
      .limit(1);
    return existing ? toRecord(existing) : null;
  }
}
