import { describe, expect, it } from 'vitest';
import { addStaffSchema, setPermissionsSchema } from './schemas.js';

describe('staff DTOs', () => {
  it('normalises the email and sorts / de-duplicates permissions', () => {
    const parsed = addStaffSchema.parse({
      email: '  Some.One@Example.COM ',
      permissions: ['users.view', 'pandits.view', 'users.view'],
    });
    expect(parsed).toEqual({
      email: 'some.one@example.com',
      permissions: ['pandits.view', 'users.view'],
    });
  });

  it('rejects unknown permissions, unknown keys and bad emails', () => {
    expect(addStaffSchema.safeParse({ email: 'a@b.co', permissions: ['root'] }).success).toBe(
      false,
    );
    expect(
      addStaffSchema.safeParse({ email: 'a@b.co', permissions: [], role: 'admin' }).success,
    ).toBe(false);
    expect(addStaffSchema.safeParse({ email: 'nope', permissions: [] }).success).toBe(false);
    expect(addStaffSchema.safeParse({ permissions: [] }).success).toBe(false);
  });

  it('requires pandits.view with any other pandits.* permission', () => {
    for (const p of ['pandits.documents', 'pandits.review', 'pandits.approve', 'pandits.manage']) {
      const bad = setPermissionsSchema.safeParse({ permissions: [p] });
      expect(bad.success).toBe(false);
      if (!bad.success) expect(bad.error.issues[0]?.message).toMatch(/pandits\.view is required/);
      expect(setPermissionsSchema.safeParse({ permissions: ['pandits.view', p] }).success).toBe(
        true,
      );
    }
    expect(setPermissionsSchema.safeParse({ permissions: ['training.manage'] }).success).toBe(true);
    expect(setPermissionsSchema.safeParse({ permissions: [] }).success).toBe(true);
  });
});
