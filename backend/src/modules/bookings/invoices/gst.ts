export interface GstSplit {
  taxablePaise: number;
  gstPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  /** `intra` = CGST + SGST (customer in the seller's state), `inter` = IGST. */
  supply: 'intra' | 'inter';
}

const norm = (s: string | null | undefined): string =>
  (s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');

/**
 * Intra-state only when BOTH states are known and equal. An unknown customer state (an online booking with no address and
 * no default address) is IGST: the documented default, because claiming a state we do not know would be the worse error.
 */
export function isIntraState(
  customerState: string | null | undefined,
  sellerState: string,
): boolean {
  const c = norm(customerState);
  return c !== '' && c === norm(sellerState);
}

/**
 * Splits the GST that the stored quote adds on top of the priced lines (`taxablePaise + gstPaise = totalPaise`). Intra-state halves the
 * tax: CGST is the floor of half, SGST takes the odd paisa, so CGST + SGST = GST exactly (the table enforces it).
 */
export function splitGst(
  quote: { taxablePaise: number; gstPaise: number },
  intra: boolean,
): GstSplit {
  const cgst = intra ? Math.floor(quote.gstPaise / 2) : 0;
  const sgst = intra ? quote.gstPaise - cgst : 0;
  return {
    taxablePaise: quote.taxablePaise,
    gstPaise: quote.gstPaise,
    cgstPaise: cgst,
    sgstPaise: sgst,
    igstPaise: intra ? 0 : quote.gstPaise,
    supply: intra ? 'intra' : 'inter',
  };
}

/** What the original invoice recorded (its stored split), the base of every credit note against it. */
export interface InvoiceTax {
  taxablePaise: number;
  gstPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
}

/**
 * The invoice's own supply decision, read from what it STORED (never recomputed from today's seller or address):
 * CGST/SGST present = intra-state, otherwise inter-state. A zero-GST invoice has nothing to split and reads as inter.
 */
export function invoiceSupply(inv: InvoiceTax): 'intra' | 'inter' {
  return inv.cgstPaise + inv.sgstPaise > 0 ? 'intra' : 'inter';
}

/** Half-up integer division of non-negative integers (BigInt: no float error on large amounts). */
export function divRoundHalfUp(num: bigint, den: bigint): bigint {
  return (2n * num + den) / (2n * den);
}

export interface CreditSplit extends GstSplit {
  /** The refund amount, GST included: `taxablePaise + gstPaise`. */
  amountPaise: number;
}

/**
 * Splits a refund of `amountPaise` (GST included) into taxable value and tax, proportional to the invoice.
 * The rounding is CUMULATIVE half-up: the tax credited up to and including this note is
 * `round(invoiceGst x creditedAfter / invoiceTotal)` and this note carries the difference to what was credited before.
 * So each note is within one paisa of its exact share and the notes of one invoice always sum to exactly
 * the invoice's own taxable / GST / CGST / SGST / IGST when the invoice is credited in full, however it is cut.
 * Intra-state halves the tax the same way as the invoice does (CGST = floor(GST / 2), SGST the rest), also cumulatively.
 */
export function splitCredit(
  invoice: InvoiceTax,
  creditedSoFarPaise: number,
  amountPaise: number,
): CreditSplit {
  const total = invoice.taxablePaise + invoice.gstPaise;
  const after = creditedSoFarPaise + amountPaise;
  if (!(total > 0) || !(amountPaise > 0) || creditedSoFarPaise < 0 || after > total) {
    throw new RangeError('credit amount is outside the invoice total');
  }
  const gstUpTo = (credited: number): number =>
    Number(divRoundHalfUp(BigInt(invoice.gstPaise) * BigInt(credited), BigInt(total)));
  const gstAfter = gstUpTo(after);
  const gst = gstAfter - gstUpTo(creditedSoFarPaise);
  const supply = invoiceSupply(invoice);
  const intra = supply === 'intra';
  const cgst = intra ? Math.floor(gstAfter / 2) - Math.floor(gstUpTo(creditedSoFarPaise) / 2) : 0;
  return {
    amountPaise,
    taxablePaise: amountPaise - gst,
    gstPaise: gst,
    cgstPaise: cgst,
    sgstPaise: intra ? gst - cgst : 0,
    igstPaise: intra ? 0 : gst,
    supply,
  };
}
