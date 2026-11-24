import 'reflect-metadata';
import { METHOD_METADATA } from '@nestjs/common/constants';
import { describe, expect, it } from 'vitest';
import type { Role } from '../../db/schema/enums.js';
import type { Permission } from '../../db/schema/permissions.js';
import { AdminUsersController } from '../admin/admin-users.controller.js';
import { PERMISSIONS_KEY, ROLES_KEY } from '../auth/decorators.js';
import {
  AdminPoliciesController,
  AdminTrainingController,
} from '../pandits/admin-content.controller.js';
import { AdminHiringController } from '../hiring/hiring-admin.controller.js';
import { AdminPanditsController } from '../pandits/admin-pandits.controller.js';
import { AdminPermissionsController, AdminStaffController } from './admin-staff.controller.js';

type Access = 'admin-only' | 'any-staff' | Permission[];

/**
 * The access matrix for EVERY /admin route, written out. A new route that is missing here fails the
 * test, so nothing under /admin can ship without a conscious decision about who may call it.
 */
const MATRIX: Array<[new (...args: never[]) => object, Record<string, Access>]> = [
  [AdminUsersController, { list: ['users.view'], grant: 'admin-only', revoke: 'admin-only' }],
  [
    AdminPanditsController,
    {
      list: ['pandits.view'],
      counts: ['pandits.view'],
      detail: ['pandits.view'],
      documentUrl: ['pandits.view', 'pandits.documents'],
      reviewDocument: ['pandits.view', 'pandits.documents'],
      bankStatus: ['pandits.view', 'pandits.review'],
      // The requested action's permission (review / approve / manage) is checked in the service.
      transition: ['pandits.view'],
    },
  ],
  [
    AdminTrainingController,
    {
      list: ['training.manage'],
      create: ['training.manage'],
      update: ['training.manage'],
      remove: ['training.manage'],
    },
  ],
  [AdminPoliciesController, { list: ['policies.manage'], create: ['policies.manage'] }],
  [
    AdminStaffController,
    { list: 'admin-only', add: 'admin-only', setPermissions: 'admin-only', remove: 'admin-only' },
  ],
  [AdminPermissionsController, { mine: 'any-staff' }],
  [
    AdminHiringController,
    {
      list: ['hiring.view'],
      counts: ['hiring.view'],
      detail: ['hiring.view'],
      documentUrl: ['hiring.view', 'hiring.documents'],
      reviewDocument: ['hiring.view', 'hiring.documents'],
      transition: ['hiring.view', 'hiring.review'],
      createAccount: ['hiring.view', 'hiring.accounts'],
      resetPassword: ['hiring.view', 'hiring.accounts'],
    },
  ],
];

const routesOf = (cls: new (...args: never[]) => object): string[] =>
  Object.getOwnPropertyNames(cls.prototype).filter(
    (name) =>
      name !== 'constructor' &&
      Reflect.getMetadata(METHOD_METADATA, (cls.prototype as Record<string, () => void>)[name]!) !==
        undefined,
  );

const metaOf = <T>(
  key: string,
  cls: new (...args: never[]) => object,
  method: string,
): T | undefined =>
  (Reflect.getMetadata(key, (cls.prototype as Record<string, () => void>)[method]!) as
    T | undefined) ?? (Reflect.getMetadata(key, cls) as T | undefined);

describe('admin route access matrix', () => {
  for (const [cls, expected] of MATRIX) {
    describe(cls.name, () => {
      it('declares exactly the routes in the matrix', () => {
        expect(routesOf(cls).sort()).toEqual(Object.keys(expected).sort());
      });

      for (const [method, access] of Object.entries(expected)) {
        it(`${method}: ${Array.isArray(access) ? access.join(' + ') : access}`, () => {
          const roles = metaOf<Role[]>(ROLES_KEY, cls, method) ?? [];
          const perms = metaOf<Permission[]>(PERMISSIONS_KEY, cls, method);
          // Every admin route must name its audience explicitly.
          expect(roles.length).toBeGreaterThan(0);
          expect(roles).toContain('admin');
          expect(roles).toContain('super_admin');
          expect(roles).not.toContain('customer');
          expect(roles).not.toContain('pandit');

          if (access === 'admin-only') {
            expect(roles).not.toContain('staff');
          } else if (access === 'any-staff') {
            expect(roles).toContain('staff');
          } else {
            // A staff-reachable route MUST demand exactly these permissions.
            expect(roles).toContain('staff');
            expect(perms).toEqual(access);
          }
        });
      }
    });
  }
});
