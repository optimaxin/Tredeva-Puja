import { describe, expect, it } from 'vitest';
import {
  ACTION_PERMISSION,
  effectivePermissions,
  hasAll,
  PERMISSION_DESCRIPTIONS,
  permissionSetProblem,
  PERMISSIONS,
  sortPermissions,
} from './permissions.js';
import { PANDIT_ACTIONS } from '../pandits/verification-state-machine.js';

describe('permissions', () => {
  it('admin and super_admin hold every permission regardless of rows', () => {
    expect(effectivePermissions(['customer', 'admin'], [])).toEqual([...PERMISSIONS]);
    expect(effectivePermissions(['super_admin'], ['users.view'])).toEqual([...PERMISSIONS]);
  });

  it('staff hold only their granted set, in catalogue order', () => {
    expect(effectivePermissions(['customer', 'staff'], ['users.view', 'pandits.view'])).toEqual([
      'pandits.view',
      'users.view',
    ]);
    expect(effectivePermissions(['customer', 'staff'], [])).toEqual([]);
  });

  it('ignores stale permission rows of a user who is not staff', () => {
    expect(effectivePermissions(['customer'], ['pandits.view'])).toEqual([]);
    expect(effectivePermissions(['customer', 'pandit'], ['pandits.approve'])).toEqual([]);
  });

  it('requires pandits.view with any other pandits.* write permission', () => {
    expect(permissionSetProblem(['pandits.approve'])).toMatch(/pandits\.view is required/);
    expect(permissionSetProblem(['pandits.view', 'pandits.approve'])).toBeNull();
    expect(permissionSetProblem(['users.view', 'training.manage'])).toBeNull();
    expect(permissionSetProblem([])).toBeNull();
  });

  it('requires hiring.view with any other hiring.* permission', () => {
    expect(permissionSetProblem(['hiring.accounts'])).toMatch(/hiring\.view is required/);
    expect(permissionSetProblem(['hiring.review', 'pandits.view'])).toMatch(/hiring\.view/);
    expect(permissionSetProblem(['hiring.view', 'hiring.accounts'])).toBeNull();
    expect(permissionSetProblem(['hiring.view'])).toBeNull();
  });

  it('settings.manage exists, is described, and admins hold it implicitly while staff need it ticked', () => {
    expect(PERMISSIONS).toContain('settings.manage');
    expect(PERMISSION_DESCRIPTIONS['settings.manage']).toMatch(/seller/i);
    expect(effectivePermissions(['admin'], [])).toContain('settings.manage');
    expect(effectivePermissions(['staff'], [])).not.toContain('settings.manage');
    expect(effectivePermissions(['staff'], ['settings.manage'])).toEqual(['settings.manage']);
  });

  it('has a description for every permission', () => {
    for (const p of PERMISSIONS) expect(PERMISSION_DESCRIPTIONS[p].length).toBeGreaterThan(10);
  });

  it('maps every admin action to a permission (submit is the pandit own action)', () => {
    for (const a of PANDIT_ACTIONS) {
      if (a === 'submit') continue;
      expect(ACTION_PERMISSION[a]).toBeDefined();
    }
    expect(ACTION_PERMISSION.approve).toBe('pandits.approve');
    expect(ACTION_PERMISSION.suspend).toBe('pandits.manage');
    expect(ACTION_PERMISSION.reject).toBe('pandits.review');
  });

  it('sorts and de-duplicates', () => {
    expect(sortPermissions(['users.view', 'pandits.view', 'users.view'])).toEqual([
      'pandits.view',
      'users.view',
    ]);
    expect(hasAll(['pandits.view'], ['pandits.view', 'pandits.documents'])).toBe(false);
  });
});
