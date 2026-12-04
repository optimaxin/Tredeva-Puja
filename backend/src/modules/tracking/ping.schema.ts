import { z } from 'zod';
import { BATCH_MAX_POINTS, MAX_ACCURACY_M } from './tracking.constants.js';

/** `tracking.ping`. `ts` is the device clock in epoch milliseconds. */
export const pingSchema = z.strictObject({
  bookingId: z.uuid(),
  lat: z.number().finite().min(-90).max(90),
  lng: z.number().finite().min(-180).max(180),
  accuracy: z.number().finite().min(0).max(MAX_ACCURACY_M).optional(),
  ts: z.number().int().positive(),
});
export type PingPayload = z.infer<typeof pingSchema>;

/** `POST /pandit/jobs/:bookingId/locations`: points recorded on the device while the socket was down or the screen off. */
export const locationBatchSchema = z.strictObject({
  points: z
    .array(
      z.strictObject({
        lat: z.number().finite().min(-90).max(90),
        lng: z.number().finite().min(-180).max(180),
        accuracy: z.number().finite().min(0).max(MAX_ACCURACY_M).optional(),
        recordedAt: z.iso.datetime({ offset: true }),
      }),
    )
    .min(1)
    .max(BATCH_MAX_POINTS),
});
export type LocationBatch = z.infer<typeof locationBatchSchema>;
export const locationBatchResultSchema = z.object({
  accepted: z.number().int(),
  duplicates: z.number().int(),
  rejected: z.number().int(),
});
export type LocationBatchResult = z.infer<typeof locationBatchResultSchema>;
