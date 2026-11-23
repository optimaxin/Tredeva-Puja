import { describe, expect, it } from 'vitest';
import { codeOf } from '../pandits/testing/helpers.js';
import { createStaffKit } from './testing/kit.js';

describe('StaffService', () => {
  describe('add', () => {
    it('makes an existing user staff with the ticked features and audits it', async () => {
      const kit = createStaffKit();
      const admin = kit.admin();
      const person = kit.signUp('person-1', 'Person.One@Example.com');

      const member = await kit.service.add(
        admin,
        { email: 'person.one@example.com', permissions: ['pandits.view', 'users.view'] },
        kit.meta,
      );

      expect(member).toMatchObject({
        userId: person.id,
        displayName: 'person-1',
        permissions: ['pandits.view', 'users.view'],
      });
      expect(member.email).toMatch(/^p\*+@example\.com$|\*/); // masked, never the plaintext
      expect(member.email).not.toContain('person.one');
      expect(await kit.identity.users.getRoles(person.id)).toEqual(['customer', 'staff']);
      expect(kit.identity.store.audit).toHaveLength(1);
      expect(kit.identity.store.audit[0]).toMatchObject({
        actorUserId: admin.id,
        action: 'staff.add',
        targetType: 'user',
        targetId: person.id,
        requestId: 'req-test',
        before: { roles: ['customer'], permissions: [] },
        after: { roles: ['customer', 'staff'], permissions: ['pandits.view', 'users.view'] },
      });
    });

    it('mirrors the staff role into Firebase claims after the commit', async () => {
      const kit = createStaffKit();
      const person = kit.signUp('person-2', 'two@example.com');
      await kit.service.add(kit.admin(), { email: 'two@example.com', permissions: [] }, kit.meta);
      expect(kit.verifier.claimWrites).toEqual([
        { firebaseUid: 'person-2', roles: ['customer', 'staff'] },
      ]);
      expect(person.id).toBeTruthy();
    });

    it('may start with no features at all', async () => {
      const kit = createStaffKit();
      kit.signUp('p', 'p@example.com');
      const member = await kit.service.add(
        kit.admin(),
        { email: 'p@example.com', permissions: [] },
        kit.meta,
      );
      expect(member.permissions).toEqual([]);
    });

    it('404 USER_NOT_FOUND when nobody has that email', async () => {
      const kit = createStaffKit();
      expect(
        await codeOf(
          kit.service.add(kit.admin(), { email: 'nobody@example.com', permissions: [] }, kit.meta),
        ),
      ).toBe('USER_NOT_FOUND');
      expect(kit.identity.store.audit).toHaveLength(0);
    });

    it('409 ALREADY_STAFF the second time', async () => {
      const kit = createStaffKit();
      kit.signUp('p', 'p@example.com');
      const admin = kit.admin();
      await kit.service.add(admin, { email: 'p@example.com', permissions: [] }, kit.meta);
      expect(
        await codeOf(kit.service.add(admin, { email: 'p@example.com', permissions: [] }, kit.meta)),
      ).toBe('ALREADY_STAFF');
    });

    it('409 ALREADY_ADMIN for an admin or super_admin', async () => {
      const kit = createStaffKit();
      kit.signUp('a', 'a@example.com', ['customer', 'admin']);
      kit.signUp('s', 's@example.com', ['customer', 'super_admin']);
      const admin = kit.admin();
      for (const email of ['a@example.com', 's@example.com']) {
        expect(await codeOf(kit.service.add(admin, { email, permissions: [] }, kit.meta))).toBe(
          'ALREADY_ADMIN',
        );
      }
    });

    it('rolls everything back when the audit row cannot be written', async () => {
      const kit = createStaffKit();
      const person = kit.signUp('p', 'p@example.com');
      kit.identity.store.auditFault = new Error('audit down');
      await expect(
        kit.service.add(
          kit.admin(),
          { email: 'p@example.com', permissions: ['users.view'] },
          kit.meta,
        ),
      ).rejects.toThrow('audit down');
      expect(await kit.identity.users.getRoles(person.id)).toEqual(['customer']);
      expect(kit.identity.store.permissions).toHaveLength(0);
      expect(kit.verifier.claimWrites).toHaveLength(0);
    });

    it('a Firebase failure after the commit does not undo or fail the change', async () => {
      const kit = createStaffKit();
      const person = kit.signUp('p', 'p@example.com');
      kit.verifier.setRoleClaims = () => Promise.reject(new Error('firebase down'));
      const member = await kit.service.add(
        kit.admin(),
        { email: 'p@example.com', permissions: [] },
        kit.meta,
      );
      expect(member.userId).toBe(person.id);
      expect(await kit.identity.users.getRoles(person.id)).toContain('staff');
    });
  });

  describe('setPermissions', () => {
    it('replaces the set, keeps unchanged rows, and audits before/after', async () => {
      const kit = createStaffKit();
      const admin = kit.admin();
      const person = kit.signUp('p', 'p@example.com');
      await kit.service.add(
        admin,
        { email: 'p@example.com', permissions: ['pandits.view', 'users.view'] },
        kit.meta,
      );
      const kept = kit.identity.store.permissions.find((x) => x.permission === 'users.view')!;

      const member = await kit.service.setPermissions(
        admin,
        person.id,
        { permissions: ['pandits.view', 'users.view', 'pandits.review'] },
        kit.meta,
      );
      expect(member.permissions).toEqual(['pandits.view', 'pandits.review', 'users.view']);
      expect(kit.identity.store.permissions.find((x) => x.permission === 'users.view')).toBe(kept);

      await kit.service.setPermissions(admin, person.id, { permissions: [] }, kit.meta);
      expect(kit.identity.store.permissions).toHaveLength(0);
      const last = kit.identity.store.audit.at(-1)!;
      expect(last).toMatchObject({ action: 'staff.permissions.set' });
      expect(last.before).toMatchObject({
        permissions: ['pandits.view', 'pandits.review', 'users.view'],
      });
      expect(last.after).toMatchObject({ permissions: [] });
    });

    it('404 STAFF_NOT_FOUND for a user who is not staff or does not exist', async () => {
      const kit = createStaffKit();
      const admin = kit.admin();
      const customer = kit.signUp('c', 'c@example.com');
      expect(
        await codeOf(kit.service.setPermissions(admin, customer.id, { permissions: [] }, kit.meta)),
      ).toBe('STAFF_NOT_FOUND');
      expect(
        await codeOf(
          kit.service.setPermissions(
            admin,
            '00000000-0000-4000-8000-000000000000',
            { permissions: [] },
            kit.meta,
          ),
        ),
      ).toBe('STAFF_NOT_FOUND');
    });
  });

  describe('remove', () => {
    it('removes the staff role and every permission in one go, and syncs claims', async () => {
      const kit = createStaffKit();
      const admin = kit.admin();
      const person = kit.signUp('p', 'p@example.com');
      await kit.service.add(
        admin,
        { email: 'p@example.com', permissions: ['users.view'] },
        kit.meta,
      );
      await kit.service.remove(admin, person.id, kit.meta);
      expect(await kit.identity.users.getRoles(person.id)).toEqual(['customer']);
      expect(kit.identity.store.permissions).toHaveLength(0);
      expect(kit.verifier.claimWrites.at(-1)).toEqual({ firebaseUid: 'p', roles: ['customer'] });
      expect(kit.identity.store.audit.at(-1)).toMatchObject({
        action: 'staff.remove',
        before: { roles: ['customer', 'staff'], permissions: ['users.view'] },
        after: { roles: ['customer'], permissions: [] },
      });
    });

    it('404 STAFF_NOT_FOUND for a non-staff user, a second removal, or an unknown id', async () => {
      const kit = createStaffKit();
      const admin = kit.admin();
      const person = kit.signUp('p', 'p@example.com');
      expect(await codeOf(kit.service.remove(admin, person.id, kit.meta))).toBe('STAFF_NOT_FOUND');
      await kit.service.add(admin, { email: 'p@example.com', permissions: [] }, kit.meta);
      await kit.service.remove(admin, person.id, kit.meta);
      expect(await codeOf(kit.service.remove(admin, person.id, kit.meta))).toBe('STAFF_NOT_FOUND');
      expect(
        await codeOf(kit.service.remove(admin, '00000000-0000-4000-8000-000000000000', kit.meta)),
      ).toBe('STAFF_NOT_FOUND');
    });

    it('rolls back when the audit row cannot be written', async () => {
      const kit = createStaffKit();
      const admin = kit.admin();
      const person = kit.signUp('p', 'p@example.com');
      await kit.service.add(
        admin,
        { email: 'p@example.com', permissions: ['users.view'] },
        kit.meta,
      );
      kit.identity.store.auditFault = new Error('audit down');
      await expect(kit.service.remove(admin, person.id, kit.meta)).rejects.toThrow('audit down');
      expect(await kit.identity.users.getRoles(person.id)).toContain('staff');
      expect(kit.identity.store.permissions).toHaveLength(1);
    });
  });

  describe('list', () => {
    it('lists staff newest first with masked emails and paginates', async () => {
      const kit = createStaffKit();
      const admin = kit.admin();
      for (let i = 0; i < 5; i++) {
        kit.signUp(`s${i}`, `s${i}@example.com`);
        await kit.service.add(
          admin,
          { email: `s${i}@example.com`, permissions: i % 2 ? ['users.view'] : [] },
          kit.meta,
        );
      }
      kit.signUp('not-staff', 'ns@example.com');

      const p1 = await kit.service.list({ limit: '2' });
      expect(p1.items).toHaveLength(2);
      expect(p1.items.map((m) => m.displayName)).toEqual(['s4', 's3']);
      const p2 = await kit.service.list({ limit: '2', cursor: p1.nextCursor! });
      const p3 = await kit.service.list({ limit: '2', cursor: p2.nextCursor! });
      const all = [...p1.items, ...p2.items, ...p3.items];
      expect(all.map((m) => m.displayName)).toEqual(['s4', 's3', 's2', 's1', 's0']);
      expect(p3.nextCursor).toBeNull();
      for (const m of all) expect(m.email).toMatch(/\*/);
    });

    it('rejects a forged cursor', async () => {
      const kit = createStaffKit();
      expect(await codeOf(kit.service.list({ cursor: 'not-a-cursor' }))).toBe('INVALID_CURSOR');
    });
  });
});
