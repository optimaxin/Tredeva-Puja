import { z } from 'zod';
import { PERMISSIONS } from '../../../db/schema/permissions.js';
import { permissionSetProblem, sortPermissions } from '../permissions.js';

export const userIdParamSchema = z.uuid();

const permissionList = z
  .array(z.enum(PERMISSIONS))
  .max(PERMISSIONS.length)
  .transform((list) => sortPermissions(list))
  .superRefine((list, ctx) => {
    const problem = permissionSetProblem(list);
    if (problem) ctx.addIssue({ code: 'custom', message: problem });
  });

export const addStaffSchema = z.strictObject({
  email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
  permissions: permissionList,
});
export type AddStaffBody = z.output<typeof addStaffSchema>;

export const setPermissionsSchema = z.strictObject({ permissions: permissionList });
export type SetPermissionsBody = z.output<typeof setPermissionsSchema>;

export const listStaffQuerySchema = z.object({
  cursor: z.string().max(1024).optional(),
  limit: z.string().max(10).optional(),
});
export type ListStaffQuery = z.output<typeof listStaffQuerySchema>;

export const staffMemberSchema = z.object({
  userId: z.uuid(),
  displayName: z.string().nullable(),
  /** Masked, e.g. a***@example.com */
  email: z.string().nullable(),
  permissions: z.array(z.enum(PERMISSIONS)),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type StaffMember = z.infer<typeof staffMemberSchema>;

export const staffPageSchema = z.object({
  items: z.array(staffMemberSchema),
  nextCursor: z.string().nullable(),
});

export const permissionsResponseSchema = z.object({ permissions: z.array(z.enum(PERMISSIONS)) });
