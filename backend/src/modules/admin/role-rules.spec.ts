import type { Role } from '../../db/schema/enums.js';
import { decideRoleChange } from './role-rules.js';

const actor = (...roles: Role[]) => ({ id: 'actor', roles });
const OTHER = 'someone-else';

describe('decideRoleChange', () => {
  describe.each(['grant', 'revoke'] as const)('%s', (change) => {
    it.each(['admin', 'super_admin'] as const)('only a super_admin may change %s', (role) => {
      expect(decideRoleChange(actor('super_admin'), OTHER, role, change).allowed).toBe(true);
      expect(decideRoleChange(actor('admin'), OTHER, role, change)).toMatchObject({
        allowed: false,
      });
      expect(decideRoleChange(actor('customer'), OTHER, role, change).allowed).toBe(false);
      expect(decideRoleChange(actor('pandit', 'temple_admin'), OTHER, role, change).allowed).toBe(
        false,
      );
    });

    it.each(['pandit', 'temple_admin'] as const)(
      'an admin or super_admin may change %s',
      (role) => {
        expect(decideRoleChange(actor('admin'), OTHER, role, change).allowed).toBe(true);
        expect(decideRoleChange(actor('super_admin'), OTHER, role, change).allowed).toBe(true);
        expect(decideRoleChange(actor('customer'), OTHER, role, change).allowed).toBe(false);
        expect(decideRoleChange(actor('pandit'), OTHER, role, change).allowed).toBe(false);
      },
    );
  });

  it('customer: granting is a no-op, removing is never allowed (even for super_admin)', () => {
    expect(decideRoleChange(actor('admin'), OTHER, 'customer', 'grant').allowed).toBe(true);
    expect(decideRoleChange(actor('super_admin'), OTHER, 'customer', 'revoke')).toEqual({
      allowed: false,
      reason: 'The customer role cannot be removed',
    });
    expect(decideRoleChange(actor('super_admin'), 'actor', 'customer', 'revoke').allowed).toBe(
      false,
    );
  });

  it('nobody can remove their own super_admin, but others can', () => {
    expect(decideRoleChange(actor('super_admin'), 'actor', 'super_admin', 'revoke')).toEqual({
      allowed: false,
      reason: 'You cannot remove your own super_admin role',
    });
    expect(decideRoleChange(actor('super_admin'), OTHER, 'super_admin', 'revoke').allowed).toBe(
      true,
    );
  });

  it('a super_admin may still drop their own lesser roles and grant themselves nothing special', () => {
    expect(decideRoleChange(actor('super_admin'), 'actor', 'admin', 'revoke').allowed).toBe(true);
    expect(decideRoleChange(actor('admin'), 'actor', 'super_admin', 'grant').allowed).toBe(false);
  });

  it('staff can only be managed from /admin/staff, never as a plain role', () => {
    for (const a of ['admin', 'super_admin'] as const) {
      for (const change of ['grant', 'revoke'] as const) {
        const d = decideRoleChange(actor(a), OTHER, 'staff', change);
        expect(d.allowed).toBe(false);
        if (!d.allowed) expect(d.reason).toMatch(/\/admin\/staff/);
      }
    }
  });
});
