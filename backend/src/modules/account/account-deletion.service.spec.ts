import { describe, expect, it } from 'vitest';
import { createInMemoryIdentity } from '../users/testing/in-memory.js';
import { DeletionBlockedError } from './account-deletion.repository.js';
import { AccountDeletionService } from './account-deletion.service.js';
import { RecordingIdentityRevoker } from './identity-revoker.js';
import { InMemoryAccountDeletionRepository } from './testing/in-memory.js';

const CTX = { requestId: 'req-1', ip: '1.2.3.4' };
const code = (e: unknown) => (e as { getResponse(): { code: string } }).getResponse().code;

function setup() {
  const mem = createInMemoryIdentity();
  const repo = new InMemoryAccountDeletionRepository(mem.store);
  const revoker = new RecordingIdentityRevoker();
  const removed: string[] = [];
  const storage = { remove: (p: string) => { removed.push(p); return Promise.resolve(); } } as never;
  const now = new Date('2026-12-04T10:00:00Z');
  const svc = new AccountDeletionService(repo, revoker, mem.audit, storage, () => now);
  const user = mem.users.seedUser('uid-1', ['customer'], { displayName: 'Asha', phoneHash: 'p' });
  return { mem, repo, revoker, removed, svc, user, now };
}

describe('AccountDeletionService', () => {
  it('404s for an unknown or already deleted user', async () => {
    const { svc, user } = setup();
    await expect(svc.deleteAccount('00000000-0000-4000-8000-000000000000', CTX)).rejects.toSatisfy((e) => code(e) === 'USER_NOT_FOUND');
    await svc.deleteAccount(user.id, CTX);
    await expect(svc.deleteAccount(user.id, CTX)).rejects.toSatisfy((e) => code(e) === 'USER_NOT_FOUND');
  });

  it('maps a blocker that appears inside the locked transaction to the same 409', async () => {
    const { svc, repo, user, revoker } = setup();
    repo.anonymise = () => Promise.reject(new DeletionBlockedError({ activeBookings: 0, openSubscriptions: 0, pendingPayouts: 1 }));
    await expect(svc.deleteAccount(user.id, CTX)).rejects.toSatisfy((e) => code(e) === 'ACCOUNT_HAS_PENDING_PAYOUTS');
    expect(revoker.revoked).toHaveLength(0);
  });

  it('removes KYC objects, revokes the ORIGINAL uid, audits without personal data and returns the time', async () => {
    const { svc, repo, user, revoker, removed, mem, now } = setup();
    repo.documents.set(user.id, ['kyc/a.png', 'kyc/b.pdf']);
    const res = await svc.deleteAccount(user.id, CTX);
    expect(res).toEqual({ status: 'deleted', deletedAt: now.toISOString() });
    expect(removed).toEqual(['kyc/a.png', 'kyc/b.pdf']);
    expect(revoker.revoked).toEqual(['uid-1']);
    expect(mem.store.audit[0]).toMatchObject({
      action: 'account.delete', requestId: 'req-1', ip: '1.2.3.4', after: { identityRevoked: true, documentsRemoved: 2 },
    });
    expect(JSON.stringify(mem.store.audit[0])).not.toContain('Asha');
  });

  it('erases the WhatsApp consent of the deleted user', async () => {
    const { svc, repo, user } = setup();
    repo.whatsappConsentUsers.add(user.id);
    await svc.deleteAccount(user.id, CTX);
    expect(repo.whatsappConsentUsers.has(user.id)).toBe(false);
  });
});
