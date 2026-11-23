import { z } from 'zod';
import { LOCALES, ROLES } from '../../db/schema/enums.js';

export const roleParamSchema = z.enum(ROLES);
export const userIdParamSchema = z.uuid();

export const listUsersQuerySchema = z.object({
  cursor: z.string().max(1024).optional(),
  limit: z.string().max(10).optional(),
  role: z.enum(ROLES).optional(),
});
export type ListUsersQuery = z.output<typeof listUsersQuerySchema>;

export const adminUserRowSchema = z.object({
  id: z.uuid(),
  displayName: z.string().nullable(),
  /** Masked, e.g. a***@example.com */
  email: z.string().nullable(),
  /** Masked, e.g. +91*****3210 */
  phone: z.string().nullable(),
  locale: z.enum(LOCALES),
  roles: z.array(z.enum(ROLES)),
  createdAt: z.iso.datetime(),
});
export type AdminUserRow = z.infer<typeof adminUserRowSchema>;

export const adminUserPageSchema = z.object({
  items: z.array(adminUserRowSchema),
  nextCursor: z.string().nullable(),
});

export const rolesResponseSchema = z.object({ roles: z.array(z.enum(ROLES)) });
