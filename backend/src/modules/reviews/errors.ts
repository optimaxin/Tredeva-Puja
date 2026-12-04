import { HttpException, HttpStatus } from '@nestjs/common';

const err = (status: HttpStatus, code: string, message: string, details?: unknown) =>
  new HttpException({ code, message, ...(details !== undefined ? { details } : {}) }, status);

export const reviewNotFound = () => err(HttpStatus.NOT_FOUND, 'REVIEW_NOT_FOUND', 'Review not found');
export const reviewNotAllowed = (status: string) =>
  err(HttpStatus.CONFLICT, 'REVIEW_NOT_ALLOWED', 'This booking cannot be reviewed yet', { status });
export const reviewWindowClosed = (closedAt: Date) =>
  err(HttpStatus.CONFLICT, 'REVIEW_WINDOW_CLOSED', 'The 14 day window to review this booking has passed', {
    closedAt: closedAt.toISOString(),
  });
export const reviewExists = () =>
  err(HttpStatus.CONFLICT, 'REVIEW_EXISTS', 'This booking already has a review');
export const reviewCallNotFound = () =>
  err(HttpStatus.NOT_FOUND, 'REVIEW_CALL_NOT_FOUND', 'Review call not found');
export const reviewCallNotPending = () =>
  err(HttpStatus.CONFLICT, 'REVIEW_CALL_NOT_PENDING', 'This call was already taken or finished');
export const reviewCallNotInProgress = () =>
  err(HttpStatus.CONFLICT, 'REVIEW_CALL_NOT_IN_PROGRESS', 'This call is not in progress');
export const reviewCallNotYours = () =>
  err(HttpStatus.FORBIDDEN, 'REVIEW_CALL_NOT_YOURS', 'This call is assigned to someone else');
