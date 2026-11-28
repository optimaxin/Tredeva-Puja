import type { AuthUser } from '../auth/auth.types.js';
import { createRealtimeKit, type RealtimeKit } from './testing/kit.js';

let kit: RealtimeKit;
beforeEach(() => {
  kit = createRealtimeKit();
});

const stranger = (roles: AuthUser['roles'] = ['customer']): AuthUser => ({
  id: '00000000-0000-4000-8000-0000000000ff',
  firebaseUid: 'uid-stranger',
  roles,
  permissions: [],
  phoneVerified: true,
  mustChangePassword: false,
});

describe('BookingAccessService', () => {
  it('resolves the owning customer, the assigned pandit and an admin; panditUserId is the pandit user', async () => {
    const { customer, pandit, bookingId } = await kit.assigned();
    const asCustomer = await kit.access.resolve(customer, bookingId);
    expect(asCustomer).toMatchObject({ party: 'customer', panditUserId: pandit.user.id });
    const asPandit = await kit.access.resolve(pandit.user, bookingId);
    expect(asPandit).toMatchObject({ party: 'pandit', panditUserId: pandit.user.id });
    for (const role of ['admin', 'super_admin'] as const) {
      expect((await kit.access.resolve(stranger([role]), bookingId))?.party).toBe('admin');
    }
  });

  it('returns null for a stranger, another pandit, a pandit-less role claim and an unknown booking', async () => {
    const { pandit, bookingId } = await kit.assigned();
    expect(await kit.access.resolve(stranger(), bookingId)).toBeNull();
    expect(await kit.access.resolve(kit.panditUser().user, bookingId)).toBeNull();
    // the assigned pandit's user id without the pandit role is not enough
    expect(await kit.access.resolve({ ...pandit.user, roles: ['customer'] }, bookingId)).toBeNull();
    expect(
      await kit.access.resolve(pandit.user, '00000000-0000-4000-8000-000000000000'),
    ).toBeNull();
  });

  it('a staff member without an admin role gets nothing', async () => {
    const { bookingId } = await kit.assigned();
    expect(await kit.access.resolve(stranger(['staff']), bookingId)).toBeNull();
  });

  it('has no pandit before assignment', async () => {
    const { u, detail } = await kit.booked();
    expect(await kit.access.resolve(u, detail.id)).toMatchObject({
      party: 'customer',
      panditUserId: null,
    });
  });

  it('resolveParticipant excludes admins but keeps both parties', async () => {
    const { customer, pandit, bookingId } = await kit.assigned();
    expect(await kit.access.resolveParticipant(stranger(['admin']), bookingId)).toBeNull();
    expect((await kit.access.resolveParticipant(customer, bookingId))?.party).toBe('customer');
    expect((await kit.access.resolveParticipant(pandit.user, bookingId))?.party).toBe('pandit');
  });
});
