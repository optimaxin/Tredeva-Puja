import { HttpException, HttpStatus } from '@nestjs/common';

const err = (status: HttpStatus, code: string, message: string, details?: unknown) =>
  new HttpException({ code, message, ...(details !== undefined ? { details } : {}) }, status);

export const captchaFailed = () =>
  err(HttpStatus.BAD_REQUEST, 'CAPTCHA_FAILED', 'The bot check failed. Please try again.');

export const duplicateApplication = () =>
  err(
    HttpStatus.CONFLICT,
    'DUPLICATE_APPLICATION',
    'An application with these identity details is already in progress',
  );

export const emailInUse = () =>
  err(HttpStatus.CONFLICT, 'EMAIL_IN_USE', 'This login email cannot be used. Choose another one.');

export const documentsNotAccepted = (missing: string[]) =>
  err(
    HttpStatus.CONFLICT,
    'DOCUMENTS_NOT_ACCEPTED',
    'The photo, Aadhaar and PAN documents must be accepted first',
    { missing },
  );

export const hiringRequired = () =>
  err(
    HttpStatus.FORBIDDEN,
    'HIRING_REQUIRED',
    'Pandit accounts are created after the hiring process. Apply at /become-a-pandit.',
  );

export const accountAlreadyCreated = () =>
  err(HttpStatus.CONFLICT, 'INVALID_TRANSITION', 'The account for this application already exists');

export const noAccountYet = () =>
  err(HttpStatus.CONFLICT, 'INVALID_TRANSITION', 'This application has no pandit account yet', {
    from: 'not account_created',
    action: 'reset_password',
  });
