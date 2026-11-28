import { Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { DbService } from '../../db/db.module.js';
import { panditProfiles } from '../../db/schema/pandits.js';

export const PANDIT_DIRECTORY = Symbol('PANDIT_DIRECTORY');

/** `bookings.pandit_id` is a pandit PROFILE id; sockets and notifications address the pandit's USER id. */
export interface PanditDirectory {
  userIdOf(panditId: string): Promise<string | null>;
  panditIdOf(userId: string): Promise<string | null>;
}

@Injectable()
export class DrizzlePanditDirectory implements PanditDirectory {
  constructor(private readonly dbService: DbService) {}

  async userIdOf(panditId: string): Promise<string | null> {
    const [row] = await this.dbService.client
      .select({ userId: panditProfiles.userId })
      .from(panditProfiles)
      .where(eq(panditProfiles.id, panditId));
    return row?.userId ?? null;
  }

  async panditIdOf(userId: string): Promise<string | null> {
    const [row] = await this.dbService.client
      .select({ id: panditProfiles.id })
      .from(panditProfiles)
      .where(eq(panditProfiles.userId, userId));
    return row?.id ?? null;
  }
}
