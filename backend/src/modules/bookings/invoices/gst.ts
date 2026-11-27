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
 * Splits the GST that is already inside the stored quote (`taxablePaise + gstPaise = totalPaise`). Intra-state halves the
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
