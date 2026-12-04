import { HttpException, HttpStatus } from '@nestjs/common';

const err = (status: HttpStatus, code: string, message: string, details?: unknown) =>
  new HttpException({ code, message, ...(details !== undefined ? { details } : {}) }, status);

/** Unknown AND malformed codes answer the same, so the endpoint is no oracle for which codes exist. */
export const referralCodeInvalid = () =>
  err(HttpStatus.NOT_FOUND, 'REFERRAL_CODE_INVALID', 'That referral code is not valid');
export const referralSelf = () =>
  err(HttpStatus.BAD_REQUEST, 'REFERRAL_SELF', 'You cannot use your own referral code');
export const referralAlreadyApplied = () =>
  err(
    HttpStatus.CONFLICT,
    'REFERRAL_ALREADY_APPLIED',
    'A referral code was already applied to your account',
  );
export const referralWindowClosed = () =>
  err(
    HttpStatus.CONFLICT,
    'REFERRAL_WINDOW_CLOSED',
    'A referral code can only be applied before your first booking',
  );
/** Same verified phone, or the referrer was referred by this user. Deliberately vague. */
export const referralNotEligible = () =>
  err(
    HttpStatus.CONFLICT,
    'REFERRAL_NOT_ELIGIBLE',
    'This referral code cannot be used on your account',
  );
export const panditProfileNotFound = () =>
  err(HttpStatus.NOT_FOUND, 'PANDIT_PROFILE_NOT_FOUND', 'Pandit profile not found');
export const tierNotFound = () =>
  err(HttpStatus.NOT_FOUND, 'TIER_NOT_FOUND', 'Reward tier not found');
export const tierThresholdTaken = () =>
  err(HttpStatus.CONFLICT, 'TIER_THRESHOLD_TAKEN', 'Another tier already has that threshold');
export const rewardsUserNotFound = () =>
  err(HttpStatus.NOT_FOUND, 'USER_NOT_FOUND', 'User not found');
export const insufficientPoints = () =>
  err(
    HttpStatus.CONFLICT,
    'INSUFFICIENT_POINTS',
    'The adjustment would take the balance below zero',
  );
