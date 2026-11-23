import { ClaimsService } from './claims.service.js';
import { FakeTokenVerifier } from './testing/fake-token-verifier.js';

describe('ClaimsService', () => {
  it('writes sorted role claims', async () => {
    const writer = new FakeTokenVerifier();
    const claims = new ClaimsService(writer);
    expect(await claims.mirror('fb1', ['pandit', 'customer'])).toBe(true);
    expect(writer.claimWrites).toEqual([{ firebaseUid: 'fb1', roles: ['customer', 'pandit'] }]);
  });

  it('skips the write when the token already carries the same roles', async () => {
    const writer = new FakeTokenVerifier();
    const claims = new ClaimsService(writer);
    expect(await claims.mirror('fb1', ['customer', 'pandit'], ['pandit', 'customer'])).toBe(false);
    expect(writer.claimWrites).toEqual([]);
  });

  it('writes when the claims differ or are missing', async () => {
    const writer = new FakeTokenVerifier();
    const claims = new ClaimsService(writer);
    await claims.mirror('fb1', ['customer'], []);
    await claims.mirror('fb1', ['customer', 'admin'], ['customer']);
    expect(writer.claimWrites).toHaveLength(2);
  });
});
