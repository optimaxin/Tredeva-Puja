import type { ChadawaConfigData } from './config.js';

export interface FeeBreakdown {
  offeringPaise: number;
  /** The convenience fee the devotee pays on top, GST inclusive. */
  feePaise: number;
  /** The fee split: `feeTaxablePaise + feeGstPaise = feePaise` (the GST is INSIDE the fee). */
  feeTaxablePaise: number;
  feeGstPaise: number;
  /** `offeringPaise + feePaise`: the Razorpay order amount. */
  totalPaise: number;
}

/** Half-up integer division (BigInt: no float error, same rule as the Phase 5 pricing engine). */
function divRoundHalfUp(num: bigint, den: bigint): number {
  return Number((2n * num + den) / (2n * den));
}

/**
 * The convenience fee, computed ONCE at quote time (docs/PHASE7_CONTRACT.md, decision 1 and 6). Pure, integer paise:
 *
 *   fee = clamp(roundHalfUp(offering x feeBps / 10000), feeMinPaise, feeMaxPaise)
 *   feeTaxable = roundHalfUp(fee x 10000 / (10000 + gstOnFeeBps)),  feeGst = fee - feeTaxable
 *   total = offering + fee
 *
 * The offering is never touched: 100 % of it is transferred to the temple, the fee stays with Trideva.
 */
export function computeFee(offeringPaise: number, config: ChadawaConfigData): FeeBreakdown {
  if (!Number.isInteger(offeringPaise) || offeringPaise <= 0) {
    throw new RangeError('offering must be a positive integer number of paise');
  }
  const raw = divRoundHalfUp(BigInt(offeringPaise) * BigInt(config.feeBps), 10_000n);
  const feePaise = Math.min(Math.max(raw, config.feeMinPaise), config.feeMaxPaise);
  const feeTaxablePaise = divRoundHalfUp(
    BigInt(feePaise) * 10_000n,
    10_000n + BigInt(config.gstOnFeeBps),
  );
  return {
    offeringPaise,
    feePaise,
    feeTaxablePaise,
    feeGstPaise: feePaise - feeTaxablePaise,
    totalPaise: offeringPaise + feePaise,
  };
}
