import { z } from 'zod';

/**
 * `chadawa_config.data` (docs/PHASE7_CONTRACT.md, decision 6): the convenience fee and the offering bounds. Business
 * numbers are configuration, never code. The seed in 0014 is a PLACEHOLDER (invented numbers, refused in prod until an
 * admin saves a version with "confirmed by business").
 */
const paise = z.number().int().min(0).max(1_000_000_000);

export const chadawaConfigDataSchema = z
  .strictObject({
    /** Fee as basis points of the offering (10000 = 100 %). */
    feeBps: z.number().int().min(0).max(2_000),
    /** The percentage fee is clamped into [feeMinPaise, feeMaxPaise] (see computeFee). */
    feeMinPaise: paise,
    feeMaxPaise: paise,
    /** GST already INSIDE the fee (never added to the offering). */
    gstOnFeeBps: z.number().int().min(0).max(5_000),
    minOfferingPaise: z.number().int().min(100).max(1_000_000_000),
    maxOfferingPaise: z.number().int().min(100).max(1_000_000_000),
    /**
     * Tax wording printed at the bottom of every receipt issued while this version is active. Edited by admins once the
     * CA has confirmed how the offering and the convenience fee are treated. Optional: older versions fall back to
     * DEFAULT_RECEIPT_TAX_NOTE.
     */
    receiptTaxNote: z.string().trim().min(1).max(600).optional(),
    /** INTERNAL record of the tax decision (who confirmed, when, reference). Never printed or sent to devotees. */
    taxNotes: z.string().trim().max(1_000).optional(),
  })
  .superRefine((c, ctx) => {
    if (c.feeMaxPaise < c.feeMinPaise) {
      ctx.addIssue({
        code: 'custom',
        path: ['feeMaxPaise'],
        message: 'must be at least feeMinPaise',
      });
    }
    if (c.maxOfferingPaise < c.minOfferingPaise) {
      ctx.addIssue({
        code: 'custom',
        path: ['maxOfferingPaise'],
        message: 'must be at least minOfferingPaise',
      });
    }
  });
/** Used until an admin saves a confirmed `receiptTaxNote`. Deliberately conservative: it claims nothing about GST. */
export const DEFAULT_RECEIPT_TAX_NOTE =
  'This receipt acknowledges the offering and is NOT a GST tax invoice for the offering. It is a computer generated document.';

export type ChadawaConfigData = z.infer<typeof chadawaConfigDataSchema>;
