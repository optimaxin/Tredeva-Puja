import { createInMemoryIdentity } from '../users/testing/in-memory.js';
import { PhoneVerificationService } from './phone-verification.service.js';

describe('PhoneVerificationService', () => {
  const setup = () => {
    const mem = createInMemoryIdentity();
    return { mem, service: new PhoneVerificationService(mem.users) };
  };

  it('isVerified reflects users.phone_verified_at', async () => {
    const { mem, service } = setup();
    const plain = mem.users.seedUser('fb-plain');
    const verified = mem.users.seedUser('fb-ok', ['customer'], { phoneVerifiedAt: new Date() });
    expect(await service.isVerified(plain.id)).toBe(false);
    expect(await service.isVerified(verified.id)).toBe(true);
  });

  it('isVerified is false for an unknown user', async () => {
    const { service } = setup();
    expect(await service.isVerified('00000000-0000-4000-8000-000000000000')).toBe(false);
  });

  it('assertVerified resolves for verified users', async () => {
    const { mem, service } = setup();
    const u = mem.users.seedUser('fb-ok', ['customer'], { phoneVerifiedAt: new Date() });
    await expect(service.assertVerified(u.id)).resolves.toBeUndefined();
  });

  it('assertVerified throws 403 PHONE_NOT_VERIFIED otherwise', async () => {
    const { mem, service } = setup();
    const u = mem.users.seedUser('fb-plain');
    for (const id of [u.id, '00000000-0000-4000-8000-000000000000']) {
      const err = (await service.assertVerified(id).catch((e: unknown) => e)) as {
        getStatus(): number;
        getResponse(): { code: string; message: string };
      };
      expect(err.getStatus()).toBe(403);
      expect(err.getResponse()).toEqual({
        code: 'PHONE_NOT_VERIFIED',
        message: 'Verify your phone number to book a puja',
      });
    }
  });
});
