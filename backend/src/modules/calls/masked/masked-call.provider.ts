export const MASKED_CALL_PROVIDER = Symbol('MASKED_CALL_PROVIDER');

export interface MaskedCallRequest {
  /** E.164-ish numbers. They exist only in memory for the duration of this request: never logged, never stored. */
  from: string;
  to: string;
  /** Our masked_calls id, echoed back by the provider's status callback. */
  customField: string;
  statusCallbackUrl: string;
}

/** Why a provider call failed, with nothing that could carry a phone number. */
export class MaskedCallProviderError extends Error {
  constructor(
    readonly httpStatus: number | null,
    readonly reason: 'rejected' | 'unreachable',
  ) {
    super(`masked call provider ${reason}${httpStatus ? ` (HTTP ${httpStatus})` : ''}`);
    this.name = 'MaskedCallProviderError';
  }
}

/** A telephony provider that rings `from`, then bridges to `to` while both see only the provider's caller id. */
export interface MaskedCallProvider {
  readonly id: 'exotel';
  isConfigured(): boolean;
  connect(req: MaskedCallRequest): Promise<{ providerCallId: string }>;
}
