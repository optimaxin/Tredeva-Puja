import { HttpException, HttpStatus } from '@nestjs/common';

const err = (status: HttpStatus, code: string, message: string, details?: unknown) =>
  new HttpException({ code, message, ...(details !== undefined ? { details } : {}) }, status);

export const offerNotFound = () => err(HttpStatus.NOT_FOUND, 'OFFER_NOT_FOUND', 'Offer not found');
export const offerExpired = () =>
  err(HttpStatus.CONFLICT, 'OFFER_EXPIRED', 'This offer has expired');
export const offerTaken = () =>
  err(HttpStatus.CONFLICT, 'OFFER_TAKEN', 'This booking is no longer available');
export const jobNotFound = () => err(HttpStatus.NOT_FOUND, 'JOB_NOT_FOUND', 'Job not found');
export const otpInvalid = (attemptsLeft: number) =>
  err(HttpStatus.CONFLICT, 'OTP_INVALID', 'That OTP is not correct', { attemptsLeft });
export const otpLocked = (retryAfterSeconds: number) =>
  err(HttpStatus.LOCKED, 'OTP_LOCKED', 'Too many wrong OTPs. Try again later.', {
    retryAfterSeconds,
  });
export const otpRateLimited = (retryAfterSeconds: number) =>
  err(HttpStatus.TOO_MANY_REQUESTS, 'OTP_RATE_LIMITED', 'Too many OTP attempts. Try again later.', {
    retryAfterSeconds,
  });
export const dispatchNotAvailable = (reason: string) =>
  err(HttpStatus.CONFLICT, 'DISPATCH_NOT_AVAILABLE', 'Dispatch cannot run for this booking', {
    reason,
  });
export const panditNotApproved = () =>
  err(HttpStatus.FORBIDDEN, 'PANDIT_NOT_APPROVED', 'Only approved pandits can use jobs');
