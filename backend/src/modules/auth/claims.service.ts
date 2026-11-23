import { Inject, Injectable } from '@nestjs/common';
import type { Role } from '../../db/schema/enums.js';
import { CLAIMS_WRITER, type ClaimsWriter } from './token-verifier.js';

/** Mirrors database roles into Firebase custom claims. The API is the only writer of claims. */
@Injectable()
export class ClaimsService {
  constructor(@Inject(CLAIMS_WRITER) private readonly writer: ClaimsWriter) {}

  /**
   * @param current the `roles` claim the caller's token already carries, when known. Skips the
   * Firebase call if it already matches, so POST /auth/session stays cheap.
   * @returns true when a write was issued.
   */
  async mirror(firebaseUid: string, roles: Role[], current?: string[]): Promise<boolean> {
    const next = [...roles].sort();
    if (current && sameSet(current, next)) return false;
    await this.writer.setRoleClaims(firebaseUid, next);
    return true;
  }
}

function sameSet(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const sortedA = [...a].sort();
  return sortedA.every((value, i) => value === b[i]);
}
