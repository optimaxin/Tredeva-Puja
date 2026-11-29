import { HttpException, HttpStatus } from '@nestjs/common';

const err = (status: HttpStatus, code: string, message: string, details?: unknown) =>
  new HttpException({ code, message, ...(details !== undefined ? { details } : {}) }, status);

export const templeAccessDenied = () =>
  err(
    HttpStatus.FORBIDDEN,
    'TEMPLE_ACCESS_DENIED',
    'This account has no active access to a temple portal',
  );
export const templeSuspended = () =>
  err(
    HttpStatus.CONFLICT,
    'TEMPLE_SUSPENDED',
    'This temple is suspended. You can look at your statistics but not change anything.',
  );
export const portalRoleTooLow = (required: string) =>
  err(HttpStatus.FORBIDDEN, 'FORBIDDEN', 'Your portal role does not allow this', { required });
export const portalUserExists = () =>
  err(HttpStatus.CONFLICT, 'PORTAL_USER_EXISTS', 'This person already has portal access');
export const portalUserNotFound = () =>
  err(HttpStatus.NOT_FOUND, 'PORTAL_USER_NOT_FOUND', 'Portal user not found');
export const requestNotFound = () =>
  err(HttpStatus.NOT_FOUND, 'TEMPLE_REQUEST_NOT_FOUND', 'Request not found');
export const requestLimit = (max: number) =>
  err(
    HttpStatus.CONFLICT,
    'TEMPLE_REQUEST_LIMIT',
    `A temple can have at most ${max} pending requests. Wait for a decision or withdraw one.`,
    { max },
  );
export const requestDuplicate = () =>
  err(
    HttpStatus.CONFLICT,
    'TEMPLE_REQUEST_DUPLICATE',
    'There is already a pending request of this kind for the same item',
  );
export const requestNotPending = (status: string) =>
  err(HttpStatus.CONFLICT, 'TEMPLE_REQUEST_NOT_PENDING', `This request is already ${status}`, {
    status,
  });
/** The approval no longer applies to the world as it is now: the request stays pending. */
export const requestNotApplicable = (reason: string) =>
  err(
    HttpStatus.CONFLICT,
    'TEMPLE_REQUEST_NOT_APPLICABLE',
    'This request can no longer be applied as filed. It stays pending: reject it or ask the temple to file it again.',
    { reason },
  );
export const slotNotEditable = (why: 'past' | 'cancelled') =>
  err(
    HttpStatus.CONFLICT,
    'SLOT_NOT_EDITABLE',
    why === 'cancelled' ? 'This slot is cancelled' : 'This slot has already started',
    { why },
  );
export const slotOverlap = () =>
  err(HttpStatus.CONFLICT, 'SLOT_OVERLAP', 'This time overlaps another open slot of the same puja');
export const exportTooLarge = (max: number) =>
  err(
    HttpStatus.PAYLOAD_TOO_LARGE,
    'EXPORT_TOO_LARGE',
    `This export would have more than ${max} rows. Choose a shorter period.`,
    { max },
  );
export const rangeTooLarge = (maxDays: number) =>
  err(
    HttpStatus.UNPROCESSABLE_ENTITY,
    'RANGE_TOO_LARGE',
    `The period can cover at most ${maxDays} days`,
    { maxDays },
  );
export const invalidRange = (message: string) =>
  err(HttpStatus.BAD_REQUEST, 'VALIDATION_ERROR', message);
export const validationFailed = (message: string, details?: unknown) =>
  err(HttpStatus.BAD_REQUEST, 'VALIDATION_ERROR', message, details);
export const authNotConfigured = () =>
  new HttpException(
    {
      code: 'AUTH_NOT_CONFIGURED',
      message: 'Resetting a password needs FIREBASE_SERVICE_ACCOUNT_JSON on this server',
    },
    HttpStatus.SERVICE_UNAVAILABLE,
  );
