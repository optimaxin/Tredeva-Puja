import { z } from 'zod';
import { MAX_ACCURACY_M } from './tracking.constants.js';

/** `tracking.ping`. `ts` is the device clock in epoch milliseconds. */
export const pingSchema = z.strictObject({
  bookingId: z.uuid(),
  lat: z.number().finite().min(-90).max(90),
  lng: z.number().finite().min(-180).max(180),
  accuracy: z.number().finite().min(0).max(MAX_ACCURACY_M).optional(),
  ts: z.number().int().positive(),
});
export type PingPayload = z.infer<typeof pingSchema>;
