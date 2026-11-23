import { Injectable } from '@nestjs/common';
import { and, asc, eq } from 'drizzle-orm';
import { DbService } from '../../../db/db.module.js';
import { addresses } from '../../../db/schema/addresses.js';
import { users } from '../../../db/schema/users.js';
import type { AddressesRepository, AddressesTx } from '../repositories/addresses.repository.js';
import type { AddressPatch, AddressRecord, NewAddress } from '../repositories/records.js';

const addressColumns = {
  id: addresses.id,
  userId: addresses.userId,
  label: addresses.label,
  line1Enc: addresses.line1Enc,
  line2Enc: addresses.line2Enc,
  landmarkEnc: addresses.landmarkEnc,
  city: addresses.city,
  state: addresses.state,
  pincode: addresses.pincode,
  latitude: addresses.latitude,
  longitude: addresses.longitude,
  isDefault: addresses.isDefault,
  createdAt: addresses.createdAt,
};

/** `location` is always derived from latitude/longitude so the two can never disagree. */
const locationFor = (latitude: number | null | undefined, longitude: number | null | undefined) =>
  latitude !== null && latitude !== undefined && longitude !== null && longitude !== undefined
    ? { latitude, longitude }
    : null;

@Injectable()
export class DrizzleAddressesRepository implements AddressesRepository {
  constructor(private readonly dbService: DbService) {}

  private get db() {
    return this.dbService.client;
  }

  list(userId: string): Promise<AddressRecord[]> {
    return this.db
      .select(addressColumns)
      .from(addresses)
      .where(eq(addresses.userId, userId))
      .orderBy(asc(addresses.createdAt), asc(addresses.id));
  }

  async findOwned(userId: string, id: string): Promise<AddressRecord | null> {
    const [row] = await this.db
      .select(addressColumns)
      .from(addresses)
      .where(and(eq(addresses.id, id), eq(addresses.userId, userId)))
      .limit(1);
    return row ?? null;
  }

  transaction<T>(userId: string, fn: (tx: AddressesTx) => Promise<T>): Promise<T> {
    return this.db.transaction(async (tx) => {
      // Serialises concurrent writers for this user: limit checks and default switching.
      await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for('update');
      const scoped: AddressesTx = {
        list: () =>
          tx
            .select(addressColumns)
            .from(addresses)
            .where(eq(addresses.userId, userId))
            .orderBy(asc(addresses.createdAt), asc(addresses.id)),
        insert: async (data: NewAddress) => {
          const [row] = await tx
            .insert(addresses)
            .values({
              userId,
              ...data,
              location: locationFor(data.latitude, data.longitude),
            })
            .returning(addressColumns);
          if (!row) throw new Error('address insert returned no row');
          return row;
        },
        update: async (id: string, patch: AddressPatch) => {
          const values = {
            ...patch,
            ...('latitude' in patch || 'longitude' in patch
              ? { location: locationFor(patch.latitude, patch.longitude) }
              : {}),
          };
          if (Object.keys(values).length === 0) {
            const [existing] = await tx
              .select(addressColumns)
              .from(addresses)
              .where(and(eq(addresses.id, id), eq(addresses.userId, userId)));
            return existing ?? null;
          }
          const [row] = await tx
            .update(addresses)
            .set(values)
            .where(and(eq(addresses.id, id), eq(addresses.userId, userId)))
            .returning(addressColumns);
          return row ?? null;
        },
        remove: async (id: string) => {
          const rows = await tx
            .delete(addresses)
            .where(and(eq(addresses.id, id), eq(addresses.userId, userId)))
            .returning({ id: addresses.id });
          return rows.length > 0;
        },
        clearDefaults: async (exceptId?: string) => {
          const rows = await tx
            .select({ id: addresses.id })
            .from(addresses)
            .where(and(eq(addresses.userId, userId), eq(addresses.isDefault, true)));
          for (const { id } of rows) {
            if (id !== exceptId) {
              await tx.update(addresses).set({ isDefault: false }).where(eq(addresses.id, id));
            }
          }
        },
      };
      return fn(scoped);
    });
  }
}
