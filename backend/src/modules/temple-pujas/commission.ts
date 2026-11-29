/**
 * Trideva's commission on a temple puja: `price * bps / 10000`, rounded half up, in whole paise. The temple receives the rest
 * (`transferPaise = pricePaise - commissionPaise`, also a DB check). Pure and golden-tested.
 */
export function splitPrice(
  pricePaise: number,
  commissionBps: number,
): { commissionPaise: number; transferPaise: number } {
  if (!Number.isSafeInteger(pricePaise) || pricePaise <= 0) {
    throw new RangeError(`price must be a positive whole number of paise, got ${pricePaise}`);
  }
  if (!Number.isInteger(commissionBps) || commissionBps < 0 || commissionBps > 10_000) {
    throw new RangeError(`commission_bps must be 0..10000, got ${commissionBps}`);
  }
  const commissionPaise = Math.floor((pricePaise * commissionBps + 5000) / 10_000);
  return { commissionPaise, transferPaise: pricePaise - commissionPaise };
}
