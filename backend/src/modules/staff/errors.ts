import { HttpException, HttpStatus } from '@nestjs/common';

const err = (status: HttpStatus, code: string, message: string, details?: unknown) =>
  new HttpException({ code, message, ...(details !== undefined ? { details } : {}) }, status);

export const userNotFound = () =>
  err(
    HttpStatus.NOT_FOUND,
    'USER_NOT_FOUND',
    'No account with that email. Ask them to sign in once, then add them.',
  );
export const alreadyStaff = () =>
  err(HttpStatus.CONFLICT, 'ALREADY_STAFF', 'This person is already a staff member');
export const alreadyAdmin = () =>
  err(
    HttpStatus.CONFLICT,
    'ALREADY_ADMIN',
    'Admins and super admins already have every feature and cannot be made staff',
  );
export const staffNotFound = () =>
  err(HttpStatus.NOT_FOUND, 'STAFF_NOT_FOUND', 'Staff member not found');
