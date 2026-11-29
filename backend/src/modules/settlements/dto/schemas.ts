import { z } from 'zod';
import { istRange, MAX_SETTLEMENT_DAYS } from '../settlement-totals.js';

/** `?temple=&from=&to=`: an inclusive IST date range of at most 92 days (real calendar dates, `to` not before `from`). */
export const settlementQuerySchema = z
  .strictObject({
    temple: z.uuid(),
    from: z.iso.date(),
    to: z.iso.date(),
  })
  .refine((q) => istRange(q.from, q.to) !== null, {
    message: `The range must run from an earlier to a later date and cover at most ${MAX_SETTLEMENT_DAYS} days`,
    path: ['to'],
  });
export type SettlementQuery = z.infer<typeof settlementQuerySchema>;
