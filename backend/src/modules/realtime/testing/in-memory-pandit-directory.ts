import type { PanditDirectory } from '../pandit-directory.js';

/** Tests: link a pandit profile id to a user id. */
export class InMemoryPanditDirectory implements PanditDirectory {
  private readonly byPandit = new Map<string, string>();
  private readonly byUser = new Map<string, string>();

  link(panditId: string, userId: string): void {
    this.byPandit.set(panditId, userId);
    this.byUser.set(userId, panditId);
  }

  userIdOf(panditId: string): Promise<string | null> {
    return Promise.resolve(this.byPandit.get(panditId) ?? null);
  }

  panditIdOf(userId: string): Promise<string | null> {
    return Promise.resolve(this.byUser.get(userId) ?? null);
  }
}
