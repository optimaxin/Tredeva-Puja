import { HttpException, HttpStatus, Inject, Injectable } from '@nestjs/common';
import { PII_CRYPTO, type PiiCrypto } from '../../common/crypto/pii-crypto.js';
import type { AddressResponse, CreateAddressInput, UpdateAddressInput } from './dto/schemas.js';
import { MAX_ADDRESSES } from './dto/schemas.js';
import { toAddressPatch, toAddressResponse, toNewAddress } from './pii-mappers.js';
import {
  ADDRESSES_REPOSITORY,
  type AddressesRepository,
} from './repositories/addresses.repository.js';

const notFound = () =>
  new HttpException(
    { code: 'ADDRESS_NOT_FOUND', message: 'Address not found' },
    HttpStatus.NOT_FOUND,
  );

@Injectable()
export class AddressesService {
  constructor(
    @Inject(ADDRESSES_REPOSITORY) private readonly repo: AddressesRepository,
    @Inject(PII_CRYPTO) private readonly crypto: PiiCrypto,
  ) {}

  async list(userId: string): Promise<{ items: AddressResponse[] }> {
    const rows = await this.repo.list(userId);
    return { items: rows.map((r) => toAddressResponse(this.crypto, r)) };
  }

  async create(userId: string, input: CreateAddressInput): Promise<AddressResponse> {
    const created = await this.repo.transaction(userId, async (tx) => {
      const existing = await tx.list();
      if (existing.length >= MAX_ADDRESSES) {
        throw new HttpException(
          {
            code: 'ADDRESS_LIMIT',
            message: `You can save at most ${MAX_ADDRESSES} addresses`,
          },
          HttpStatus.CONFLICT,
        );
      }
      // The first address is always the default.
      const isDefault = existing.length === 0 || input.isDefault;
      // Clear before insert: at most one default per user is enforced by a partial unique index.
      if (isDefault) await tx.clearDefaults();
      return tx.insert(toNewAddress(this.crypto, input, isDefault));
    });
    return toAddressResponse(this.crypto, created);
  }

  /**
   * Another user's id is indistinguishable from a missing one (404). `isDefault: false` on the
   * current default is ignored: a user with addresses always has a default, so pick another
   * address as the default instead.
   */
  async update(userId: string, id: string, input: UpdateAddressInput): Promise<AddressResponse> {
    const updated = await this.repo.transaction(userId, async (tx) => {
      const target = (await tx.list()).find((a) => a.id === id);
      if (!target) throw notFound();

      const patch = toAddressPatch(this.crypto, input);
      if (input.isDefault === true) {
        await tx.clearDefaults(id);
      } else {
        delete patch.isDefault;
      }
      const row = await tx.update(id, patch);
      if (!row) throw notFound();
      return row;
    });
    return toAddressResponse(this.crypto, updated);
  }

  async remove(userId: string, id: string): Promise<void> {
    await this.repo.transaction(userId, async (tx) => {
      const all = await tx.list();
      const target = all.find((a) => a.id === id);
      if (!target) throw notFound();
      await tx.remove(id);
      if (target.isDefault) {
        // `all` is oldest first, so the first remaining one is the oldest.
        const oldest = all.find((a) => a.id !== id);
        if (oldest) await tx.update(oldest.id, { isDefault: true });
      }
    });
  }
}
