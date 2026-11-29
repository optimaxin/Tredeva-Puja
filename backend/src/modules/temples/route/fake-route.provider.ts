/* eslint-disable @typescript-eslint/require-await -- in-process fake: async only to satisfy the RouteProvider interface */
import { randomBytes } from 'node:crypto';
import { linkedAccountError } from '../errors.js';
import type { FakePaymentProvider } from '../../bookings/payments/fake-payment.provider.js';
import {
  mapLinkedAccountStatus,
  type LinkedAccountInput,
  type LinkedAccountSnapshot,
  type ReversalResult,
  type RouteProvider,
  type RouteTransfer,
  type SettlementInput,
  type StakeholderInput,
} from './route-provider.js';

const id = (prefix: string) => `${prefix}_fake_${randomBytes(6).toString('hex')}`;

interface FakeAccount {
  id: string;
  status: 'created' | 'suspended';
  productId: string | null;
  activationStatus: string | null;
  input: LinkedAccountInput;
  /** Only the last four digits: the fake never keeps a full number either. */
  settlementLast4: string | null;
  stakeholders: string[];
}

/**
 * An in-process Route with NO money behind it, for development and tests (never reachable in staging/prod: the factory
 * only builds it next to the fake payment gateway). Transfers live in the `FakePaymentProvider` (it creates them with
 * the order and settles them on capture), so a test can follow one split end to end.
 */
export class FakeRouteProvider implements RouteProvider {
  readonly name = 'fake' as const;
  readonly accounts = new Map<string, FakeAccount>();
  /** After the settlement is submitted the Route product becomes this (default `activated`, like a dev sandbox). */
  activationAfterSettlement: string = 'activated';
  /** Reject the next reversal (to prove "reverse first, refund only after"). */
  failNextReversal: string | null = null;
  readonly reversalKeys = new Map<string, string>();
  readonly reversals: { transferId: string; amountPaise: number; key: string }[] = [];
  /** Calls in order, for assertions about ordering across providers. */
  readonly calls: string[] = [];

  constructor(private readonly gateway: FakePaymentProvider) {}

  async createLinkedAccount(input: LinkedAccountInput) {
    this.calls.push('createLinkedAccount');
    const account: FakeAccount = {
      id: id('acc'),
      status: 'created',
      productId: null,
      activationStatus: null,
      input,
      settlementLast4: null,
      stakeholders: [],
    };
    this.accounts.set(account.id, account);
    return { accountId: account.id, status: account.status };
  }

  private account(accountId: string): FakeAccount {
    const a = this.accounts.get(accountId);
    if (!a) throw linkedAccountError('BAD_REQUEST_ERROR', 'unknown linked account');
    return a;
  }

  async addStakeholder(accountId: string, _input: StakeholderInput) {
    this.calls.push('addStakeholder');
    const s = id('sth');
    this.account(accountId).stakeholders.push(s);
    return { stakeholderId: s };
  }

  async requestRouteProduct(accountId: string) {
    this.calls.push('requestRouteProduct');
    const a = this.account(accountId);
    a.productId = id('acc_prd');
    a.activationStatus = 'requested';
    return { productId: a.productId, activationStatus: a.activationStatus };
  }

  async updateSettlement(accountId: string, productId: string, input: SettlementInput) {
    this.calls.push('updateSettlement');
    const a = this.account(accountId);
    if (a.productId !== productId) throw linkedAccountError('BAD_REQUEST_ERROR', 'unknown product');
    a.settlementLast4 = input.accountNumber.slice(-4);
    a.activationStatus = this.activationAfterSettlement;
    return { activationStatus: a.activationStatus };
  }

  /** Test control: what the provider would report for this account's product. */
  setActivation(
    accountId: string,
    activation: string | null,
    accountStatus?: 'created' | 'suspended',
  ) {
    const a = this.account(accountId);
    a.activationStatus = activation;
    if (accountStatus) a.status = accountStatus;
  }

  async fetchLinkedAccount(
    accountId: string,
    productId?: string | null,
  ): Promise<LinkedAccountSnapshot> {
    this.calls.push('fetchLinkedAccount');
    const a = this.account(accountId);
    const activation = productId || a.productId ? a.activationStatus : null;
    return {
      accountId: a.id,
      accountStatus: a.status,
      productId: a.productId,
      activationStatus: activation,
      status: mapLinkedAccountStatus(a.status, activation),
      requirements: [],
    };
  }

  async fetchTransfers(paymentId: string): Promise<RouteTransfer[]> {
    this.calls.push('fetchTransfers');
    return [...this.gateway.transfers.values()]
      .filter((t) => t.paymentId === paymentId)
      .map((t) => ({
        transferId: t.id,
        source: paymentId,
        recipient: t.recipient,
        amountPaise: t.amountPaise,
        amountReversedPaise: t.amountReversedPaise,
        status: t.status,
        settlementStatus: null,
        errorCode: null,
        errorDescription: null,
      }));
  }

  async reverseTransfer(
    transferId: string,
    amountPaise: number,
    idempotencyKey: string,
  ): Promise<ReversalResult> {
    this.calls.push('reverseTransfer');
    const t = this.gateway.transfers.get(transferId);
    if (!t) throw linkedAccountError('BAD_REQUEST_ERROR', 'unknown transfer');
    if (amountPaise <= 0 || amountPaise > t.amountPaise) {
      throw linkedAccountError('INVALID_REVERSAL', 'the amount is outside the transfer amount');
    }
    if (this.failNextReversal) {
      const reason = this.failNextReversal;
      this.failNextReversal = null;
      throw linkedAccountError('BAD_REQUEST_ERROR', reason);
    }
    // Same contract as the real one: `amountPaise` is the target total reversed.
    if (t.amountReversedPaise >= amountPaise) {
      return {
        reversalId: null,
        transferId,
        amountReversedPaise: t.amountReversedPaise,
        alreadyReversed: true,
      };
    }
    const reversalId = id('rvrsl');
    this.reversals.push({
      transferId,
      amountPaise: amountPaise - t.amountReversedPaise,
      key: idempotencyKey,
    });
    this.reversalKeys.set(idempotencyKey, reversalId);
    t.amountReversedPaise = amountPaise;
    t.status = t.amountReversedPaise >= t.amountPaise ? 'reversed' : 'partially_reversed';
    return {
      reversalId,
      transferId,
      amountReversedPaise: t.amountReversedPaise,
      alreadyReversed: false,
    };
  }
}
