import type { AddressPatch, AddressRecord, NewAddress } from './records.js';

export const ADDRESSES_REPOSITORY = Symbol('ADDRESSES_REPOSITORY');

/** Operations available inside a per-user transaction (the user's rows are locked). */
export interface AddressesTx {
  /** All of the user's addresses, oldest first. */
  list(): Promise<AddressRecord[]>;
  insert(data: NewAddress): Promise<AddressRecord>;
  update(id: string, patch: AddressPatch): Promise<AddressRecord | null>;
  remove(id: string): Promise<boolean>;
  /** Sets is_default = false on every address except `exceptId`. */
  clearDefaults(exceptId?: string): Promise<void>;
}

export interface AddressesRepository {
  list(userId: string): Promise<AddressRecord[]>;
  /** Only returns the address if it belongs to `userId`. */
  findOwned(userId: string, id: string): Promise<AddressRecord | null>;
  /** Runs `fn` in one DB transaction holding a lock on the user, so limits and defaults cannot race. */
  transaction<T>(userId: string, fn: (tx: AddressesTx) => Promise<T>): Promise<T>;
}
