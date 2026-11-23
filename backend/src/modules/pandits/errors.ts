import { HttpException, HttpStatus } from '@nestjs/common';

const err = (status: HttpStatus, code: string, message: string, details?: unknown) =>
  new HttpException({ code, message, ...(details !== undefined ? { details } : {}) }, status);

export const applicationNotFound = () =>
  err(HttpStatus.NOT_FOUND, 'APPLICATION_NOT_FOUND', 'No pandit application found');
export const applicationLocked = (message = 'This application can no longer be edited') =>
  err(HttpStatus.CONFLICT, 'APPLICATION_LOCKED', message);
export const documentNotFound = () =>
  err(HttpStatus.NOT_FOUND, 'DOCUMENT_NOT_FOUND', 'Document not found');
export const documentLimit = (max: number) =>
  err(
    HttpStatus.CONFLICT,
    'DOCUMENT_LIMIT',
    `You can upload at most ${max} documents of this kind`,
  );
export const unsupportedFileType = () =>
  err(
    HttpStatus.BAD_REQUEST,
    'UNSUPPORTED_FILE_TYPE',
    'Upload a JPEG, PNG, WebP or PDF file (the file content must match its type)',
  );
export const duplicateIdentity = () =>
  err(
    HttpStatus.CONFLICT,
    'DUPLICATE_IDENTITY',
    'These identity details are already registered on another application',
  );
export const notApproved = () =>
  err(HttpStatus.CONFLICT, 'NOT_APPROVED', 'Only an approved pandit can do this');
export const noSchedule = () =>
  err(HttpStatus.CONFLICT, 'NO_SCHEDULE', 'Add at least one weekly availability window first');
export const moduleNotFound = () =>
  err(HttpStatus.NOT_FOUND, 'MODULE_NOT_FOUND', 'Training module not found');
export const policyNotFound = () =>
  err(HttpStatus.NOT_FOUND, 'POLICY_NOT_FOUND', 'Policy not found');
export const quizAttemptsExhausted = () =>
  err(
    HttpStatus.TOO_MANY_REQUESTS,
    'QUIZ_ATTEMPTS_EXHAUSTED',
    'No quiz attempts left for this module',
  );
export const invalidTransition = (from: string, action: string) =>
  err(HttpStatus.CONFLICT, 'INVALID_TRANSITION', `Cannot ${action} from ${from}`, { from, action });
export const stateChanged = () =>
  err(
    HttpStatus.CONFLICT,
    'STATE_CHANGED',
    'The application changed while you were working. Reload and try again.',
  );
export const applicationIncomplete = (missing: string[]) =>
  err(HttpStatus.CONFLICT, 'APPLICATION_INCOMPLETE', 'The application is not complete yet', {
    missing,
  });
export const approvalPrerequisitesUnmet = (missing: string[]) =>
  err(
    HttpStatus.CONFLICT,
    'APPROVAL_PREREQUISITES_UNMET',
    'Training, policy acknowledgment or bank checks are not finished',
    { missing },
  );
export const alreadyClosed = () =>
  err(HttpStatus.CONFLICT, 'ALREADY_PANDIT_OR_CLOSED', 'This pandit account has been deactivated');
export const validationError = (path: string, message: string) =>
  new HttpException(
    { code: 'VALIDATION_ERROR', message: 'Validation failed', details: [{ path, message }] },
    HttpStatus.BAD_REQUEST,
  );

/** 403 FORBIDDEN carrying the permissions the caller lacks (`details.required`). */
export const forbiddenMissing = (required: readonly string[]) =>
  err(HttpStatus.FORBIDDEN, 'FORBIDDEN', 'You do not have access to this feature', { required });
export const slugTaken = () =>
  err(HttpStatus.CONFLICT, 'SLUG_TAKEN', 'A training module with this slug already exists');
