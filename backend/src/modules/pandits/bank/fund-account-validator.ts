import type { BankStatus } from '../../../db/schema/pandit-enums.js';

export const FUND_ACCOUNT_VALIDATOR = Symbol('FUND_ACCOUNT_VALIDATOR');

export interface BankValidationInput {
  accountHolder: string;
  accountNumber: string;
  ifsc: string;
}

export interface BankValidationResult {
  status: BankStatus;
  note: string | null;
}

/**
 * Checks that a bank account exists and belongs to the named holder. The launch implementation
 * does not call a bank: it records `unverified` and an admin may mark it verified by hand. A
 * Razorpay fund-account validation implementation drops in here once Razorpay Payouts is
 * confirmed on our account (Phase 0 item 4).
 */
export interface FundAccountValidator {
  validate(input: BankValidationInput): Promise<BankValidationResult>;
}

export class UnverifiedFundAccountValidator implements FundAccountValidator {
  validate(): Promise<BankValidationResult> {
    return Promise.resolve({ status: 'unverified', note: null });
  }
}
