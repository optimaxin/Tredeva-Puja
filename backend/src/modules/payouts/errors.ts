import { HttpException, HttpStatus } from '@nestjs/common';

const err = (status: HttpStatus, code: string, message: string, details?: unknown) =>
  new HttpException({ code, message, ...(details !== undefined ? { details } : {}) }, status);

export const payoutNotFound = () =>
  err(HttpStatus.NOT_FOUND, 'PAYOUT_NOT_FOUND', 'Payout not found');
export const batchNotFound = () =>
  err(HttpStatus.NOT_FOUND, 'PAYOUT_BATCH_NOT_FOUND', 'Payout batch not found');
export const deductionNotFound = () =>
  err(HttpStatus.NOT_FOUND, 'DEDUCTION_NOT_FOUND', 'Deduction not found');
export const nothingToPay = () =>
  err(
    HttpStatus.CONFLICT,
    'NOTHING_TO_PAY',
    'No pandit has a payable balance for a batch right now',
  );
export const batchNotDraft = (status: string) =>
  err(
    HttpStatus.CONFLICT,
    'BATCH_NOT_DRAFT',
    `Only a draft batch can be changed (it is ${status})`,
    {
      status,
    },
  );
export const payoutNotRetryable = (status: string) =>
  err(
    HttpStatus.CONFLICT,
    'PAYOUT_NOT_RETRYABLE',
    `A ${status} payout cannot be retried (only failed, or stuck sending)`,
    { status },
  );
export const deductionNotOpen = (status: string) =>
  err(HttpStatus.CONFLICT, 'DEDUCTION_NOT_OPEN', `The deduction is already ${status}`, { status });
export const configInvalid = (message: string) =>
  err(HttpStatus.BAD_REQUEST, 'VALIDATION_ERROR', message);
export const panditProfileMissing = () =>
  err(HttpStatus.NOT_FOUND, 'PANDIT_NOT_FOUND', 'No pandit profile for this account');
export const payoutsNotConfigured = () =>
  err(
    HttpStatus.SERVICE_UNAVAILABLE,
    'PAYOUTS_NOT_CONFIGURED',
    'Payouts are not configured (RazorpayX keys or account number missing)',
  );

/** The provider definitively refused the payout: nothing was created, no money moved. */
export class PayoutRejectedError extends Error {
  constructor(
    readonly code: string,
    readonly description: string,
  ) {
    super(`payout rejected: ${code}`);
  }
}
/** Network failure, timeout, 429 or 5xx: the payout may or may not exist. Retry with the SAME idempotency key only. */
export class PayoutAmbiguousError extends Error {
  constructor() {
    super('payout provider outcome unknown');
  }
}
