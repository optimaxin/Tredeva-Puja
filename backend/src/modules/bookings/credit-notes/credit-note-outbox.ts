import type { OutboxDraft } from '../repositories/records.js';

/** Outbox topics of the credit note flow (see workers/outbox-topics.ts). */
export const CREDIT_NOTE_GENERATE = 'credit_note.generate';
export const CREDIT_NOTE_EMAIL = 'credit_note.email';

/** One `credit_note.generate` per refund, ever: the dedupe key is the refund id. */
export const creditNoteDraft = (refundId: string, bookingId: string): OutboxDraft => ({
  topic: CREDIT_NOTE_GENERATE,
  payload: { refundId, bookingId },
  dedupeKey: `credit-note:${refundId}`,
});
