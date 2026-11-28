import { Logger } from '@nestjs/common';
import { MetricsService } from '../../../metrics/metrics.service.js';
import {
  ADMIN_USER,
  META,
  SLUG,
  TEST_SELLER,
  createBookingsKit,
  type BookingsKit,
} from '../testing/kit.js';
import {
  NotConfiguredInvoiceStorage,
  type InMemoryInvoiceStorage,
} from '../invoices/invoice-storage.js';
import { pdfText } from '../invoices/invoice-pdf.spec.js';
import { SellerProfileService } from '../seller/seller-profile.service.js';
import { CreditNoteService } from './credit-note.service.js';

const captureMessage = vi.hoisted(() => vi.fn());
vi.mock('@sentry/node', () => ({ captureException: vi.fn(), captureMessage }));

const code = (err: unknown) => (err as { response?: { code?: string } }).response?.code;
const rejectsWith = (p: Promise<unknown>, expected: string) =>
  expect(p).rejects.toSatisfy((e: unknown) => code(e) === expected);
const outbox = (k: BookingsKit, topic: string) => k.repo.listOutbox({ topic });
const MIN = 60_000;

/** The queue consumer and the outbox drainer, in rounds: payment -> invoice -> refund -> credit note -> email. */
async function drain(k: BookingsKit, rounds = 6): Promise<void> {
  for (let i = 0; i < rounds; i++) {
    await k.drainer.tick();
    await k.settle();
  }
}

/** A paid booking whose slot is `day` December 2026, with its invoice already issued (jobs drained). */
async function invoicedOn(k: BookingsKit, day: number, address: Record<string, string> = {}) {
  const u = k.withEmail(k.user());
  const a = k.address(u.id, address);
  if (k.repo.pandits.size === 0) k.repo.seedPandit({ specializations: [SLUG] });
  const detail = await k.bookings.create(
    u,
    k.offlineBody(a.id, {
      scheduledFor: new Date(`2026-12-${String(day).padStart(2, '0')}T04:30:00.000Z`),
    }),
    {},
  );
  await k.pay(u, detail.id);
  await drain(k);
  return { u, detail, invoice: (await k.repo.findInvoice(detail.id))! };
}

const refundManually = (k: BookingsKit, bookingId: string, amountPaise: number, key: string) =>
  k.adminRefunds.manual(ADMIN_USER, bookingId, { amountPaise, reason: 'quality' }, META, key);

describe('credit note on a processed refund', () => {
  it('a cancellation refund in full yields ONE credit note: own number, the invoice split, a stored PDF, an email', async () => {
    const k = createBookingsKit();
    const { u, detail, invoice } = await invoicedOn(k, 3);
    expect(invoice.number).toBe('TP/2026-27/000001');
    await k.bookings.cancel(u, detail.id, { reason: 'plans changed' }, {});
    await drain(k);

    const [note, ...rest] = await k.repo.listCreditNotes(detail.id);
    expect(rest).toEqual([]);
    expect(note).toMatchObject({
      number: 'TPCN/2026-27/000001',
      invoiceId: invoice.id,
      amountPaise: 100_000,
      taxablePaise: invoice.taxablePaise,
      gstPaise: invoice.gstPaise,
      cgstPaise: invoice.cgstPaise,
      sgstPaise: invoice.sgstPaise,
      igstPaise: 0,
      supply: 'intra',
      sellerSnapshot: TEST_SELLER,
      storageKey: 'credit-notes/2026-27/TPCN-2026-27-000001.pdf',
    });
    expect(note!.emailedAt).not.toBeNull();
    const stored = (k.invoiceStorage as InMemoryInvoiceStorage).objects.get(note!.storageKey)!;
    expect(stored.subarray(0, 5).toString()).toBe('%PDF-');
    expect((await k.repo.findById(detail.id))?.status).toBe('refunded');
    expect((await k.metrics.creditNotesGenerated.get()).values[0]?.value).toBe(1);

    const mail = k.recorder.sent.find((m) => m.subject === `Your credit note ${note!.number}`)!;
    expect(mail.attachments![0]).toMatchObject({
      filename: 'TPCN-2026-27-000001.pdf',
      contentType: 'application/pdf',
    });
    expect(mail.text).toContain(invoice.number);
    expect(mail.text).toContain('INR 1,000.00');
  });

  it('the PDF is titled Credit Note and references the original invoice number and date', async () => {
    const k = createBookingsKit();
    const { u, detail, invoice } = await invoicedOn(k, 3);
    await k.bookings.cancel(u, detail.id, { reason: 'x' }, {});
    await drain(k);
    const note = (await k.repo.listCreditNotes(detail.id))[0]!;
    // Re-render uncompressed with the same content to read the text back (the stored one is compressed).
    const { renderInvoicePdf } = await import('../invoices/invoice-pdf.js');
    const text = pdfText(
      await renderInvoicePdf(
        {
          kind: 'credit_note',
          against: { number: invoice.number, issuedAt: invoice.issuedAt },
          number: note.number,
          issuedAt: note.issuedAt,
          seller: TEST_SELLER,
          customerName: 'Asha Verma',
          placeOfSupply: 'Karnataka',
          bookingCode: detail.code,
          pujaName: 'Satyanarayan Katha',
          scheduledFor: new Date(detail.scheduledFor),
          sacCode: '999799',
          gstBps: 1800,
          lines: [{ label: 'Refund', amountPaise: note.amountPaise }],
          totalPaise: note.amountPaise,
          gst: {
            taxablePaise: note.taxablePaise,
            gstPaise: note.gstPaise,
            cgstPaise: note.cgstPaise,
            sgstPaise: note.sgstPaise,
            igstPaise: note.igstPaise,
            supply: note.supply,
          },
        },
        { compress: false },
      ),
    );
    expect(text).toContain('CREDIT NOTE');
    expect(text).toContain(`Against invoice: ${invoice.number} dated 2026-12-01`);
  });

  it('partial refunds each get their own credit note and together equal the invoice EXACTLY (intra-state)', async () => {
    const k = createBookingsKit();
    const { detail, invoice } = await invoicedOn(k, 3);
    for (const [i, amount] of [33_333, 33_333, 33_334].entries()) {
      await refundManually(k, detail.id, amount, `m${i}`);
      await drain(k);
    }
    const notes = await k.repo.listCreditNotes(detail.id);
    expect(notes.map((n) => n.number)).toEqual([
      'TPCN/2026-27/000001',
      'TPCN/2026-27/000002',
      'TPCN/2026-27/000003',
    ]);
    const sum = (f: (n: (typeof notes)[number]) => number) => notes.reduce((a, n) => a + f(n), 0);
    expect(sum((n) => n.amountPaise)).toBe(100_000);
    expect(sum((n) => n.taxablePaise)).toBe(invoice.taxablePaise);
    expect(sum((n) => n.gstPaise)).toBe(invoice.gstPaise);
    expect(sum((n) => n.cgstPaise)).toBe(invoice.cgstPaise);
    expect(sum((n) => n.sgstPaise)).toBe(invoice.sgstPaise);
    expect(sum((n) => n.igstPaise)).toBe(0);
    expect(notes.every((n) => n.emailedAt !== null)).toBe(true);
  });

  it("inter-state: IGST only, copied from the invoice, never recomputed from today's seller", async () => {
    const k = createBookingsKit();
    const { u, detail, invoice } = await invoicedOn(k, 3, {
      state: 'Kerala',
      city: 'Kochi',
      pincode: '682001',
    });
    expect(invoice.igstPaise).toBe(invoice.gstPaise);
    // The seller moves to Kerala AFTER the invoice (an edit of the profile): the credit note must follow the invoice.
    k.repo.sellerRow = {
      ...TEST_SELLER,
      state: 'Kerala',
      legalName: 'Renamed Pvt Ltd',
      updatedBy: null,
      updatedAt: new Date(),
    };
    await k.bookings.cancel(u, detail.id, { reason: 'x' }, {});
    await drain(k);
    const note = (await k.repo.listCreditNotes(detail.id))[0]!;
    expect(note).toMatchObject({
      supply: 'inter',
      cgstPaise: 0,
      sgstPaise: 0,
      igstPaise: invoice.gstPaise,
      // the seller printed on the invoice, not the renamed one
      sellerSnapshot: TEST_SELLER,
    });
  });

  it('is idempotent: re-running the job, a replayed refund.processed and the sweep never create a second note', async () => {
    const k = createBookingsKit();
    const { u, detail } = await invoicedOn(k, 3);
    await k.bookings.cancel(u, detail.id, { reason: 'x' }, {});
    await drain(k);
    const refund = (await k.repo.listRefunds(detail.id))[0]!;
    await expect(k.creditNotes.generate(refund.id)).resolves.toBe('exists');
    await expect(k.creditNotes.generate(refund.id)).resolves.toBe('exists');
    await k.completion.onProcessed(refund.id, false);
    await k.completion.onProcessed(refund.id, false);
    k.time.now = new Date(k.time.now.getTime() + 2 * 60 * MIN);
    await expect(k.creditNotes.sweepMissing()).resolves.toBe(0);
    await drain(k);
    expect(k.repo.creditNoteRows.size).toBe(1);
    expect(k.repo.creditNoteCounters.get('2026-27')).toBe(1);
    expect(await outbox(k, 'credit_note.generate')).toHaveLength(1);
    expect(await outbox(k, 'credit_note.email')).toHaveLength(1);
    expect(k.recorder.sent.filter((m) => m.subject.startsWith('Your credit note'))).toHaveLength(1);
  });

  it('a refund that is not processed yet, or does not exist, produces nothing', async () => {
    const k = createBookingsKit();
    const { detail } = await invoicedOn(k, 3);
    await expect(k.creditNotes.generate('00000000-0000-4000-8000-000000000999')).resolves.toBe(
      'skipped',
    );
    // A refund held for approval (above the threshold) is not processed.
    const policy = (await k.repo.getActiveRefundPolicy()).data;
    await k.pricing.putRefundPolicy(
      ADMIN_USER,
      { data: { ...policy, adminApprovalAbovePaise: 1_000 }, confirmedByBusiness: true },
      META,
    );
    const r = await refundManually(k, detail.id, 20_000, 'held');
    expect(r.status).toBe('pending_approval');
    await expect(k.creditNotes.generate(r.id)).resolves.toBe('skipped');
    expect(k.repo.creditNoteRows.size).toBe(0);
  });
});

describe('no credit note without an invoice', () => {
  it('a refund on a booking that never got an invoice produces none, and queues no job', async () => {
    const k = createBookingsKit({ invoiceStorage: new NotConfiguredInvoiceStorage() });
    const u = k.withEmail(k.user());
    k.repo.seedPandit({ specializations: [SLUG] });
    const a = k.address(u.id);
    const detail = await k.bookings.create(u, k.offlineBody(a.id), {});
    await k.pay(u, detail.id);
    await drain(k);
    expect(await k.repo.findInvoice(detail.id)).toBeNull();
    await k.bookings.cancel(u, detail.id, { reason: 'x' }, {});
    await drain(k);
    expect((await k.repo.listRefunds(detail.id))[0]?.status).toBe('processed');
    expect(await outbox(k, 'credit_note.generate')).toEqual([]);
    expect(k.repo.creditNoteRows.size).toBe(0);
    const refund = (await k.repo.listRefunds(detail.id))[0]!;
    await expect(k.creditNotes.generate(refund.id)).resolves.toBe('skipped');
  });

  it('a refund processed BEFORE the invoice existed gets its credit note when the invoice is issued', async () => {
    const k = createBookingsKit({ seller: false });
    const u = k.withEmail(k.user());
    k.repo.seedPandit({ specializations: [SLUG] });
    const a = k.address(u.id);
    const detail = await k.bookings.create(u, k.offlineBody(a.id), {});
    await k.pay(u, detail.id);
    await drain(k); // invoice deferred: no seller
    expect(await k.repo.findInvoice(detail.id)).toBeNull();
    await refundManually(k, detail.id, 25_000, 'early');
    await drain(k);
    expect(await outbox(k, 'credit_note.generate')).toEqual([]); // no invoice yet: nothing queued
    // The seller is configured; the invoice job (re-enqueued by the sweep) now issues the invoice ...
    k.repo.sellerRow = { ...TEST_SELLER, updatedBy: null, updatedAt: new Date() };
    await expect(k.invoices.generate(detail.id)).resolves.toBe('created');
    // ... and queues the credit note of the refund that was already processed.
    await drain(k);
    const notes = await k.repo.listCreditNotes(detail.id);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ amountPaise: 25_000, number: 'TPCN/2026-27/000001' });
  });

  it('a duplicate-payment refund is not a GST event: the invoice stays valid and no note is issued', async () => {
    const k = createBookingsKit();
    const { u, detail } = await k.booked();
    k.withEmail(u);
    const a = await k.payments.createOrder(u, detail.id);
    const payA = (await k.repo.findPaymentByOrderId(a.orderId))!;
    k.repo.payments.get(payA.id)!.status = 'failed';
    const b = await k.payments.createOrder(u, detail.id);
    expect((await k.payments.fakeCapture(u, { orderId: b.orderId })).outcome).toBe('confirmed');
    // The customer then also pays the stale order A: it goes back in full as a duplicate.
    expect((await k.payments.fakeCapture(u, { orderId: a.orderId })).outcome).toBe('refund_queued');
    await drain(k);
    const refunds = await k.repo.listRefunds(detail.id);
    expect(refunds).toMatchObject([
      { paymentId: payA.id, status: 'processed', idempotencyKey: `duplicate:${payA.id}` },
    ]);
    // (An early `invoice.generate` can see the duplicate as "fully refunded" while both payments are still captured; once
    // the duplicate is marked refunded the sweep, or this call, issues the invoice.)
    await k.invoices.generate(detail.id);
    expect(await k.repo.findInvoice(detail.id)).not.toBeNull();
    expect(k.repo.creditNoteRows.size).toBe(0);
    await expect(k.creditNotes.generate(refunds[0]!.id)).resolves.toBe('skipped');
    k.time.now = new Date(k.time.now.getTime() + 3 * 60 * MIN);
    await expect(k.creditNotes.sweepMissing()).resolves.toBe(0); // the sweep does not chase it either
    expect(await k.repo.listRefundsMissingCreditNote(new Date(0), new Date(9e12), 10)).toEqual([]);
  });
});

describe('numbering', () => {
  it('credit note numbers are unique and gapless under concurrency (twelve at once, each refund twice)', async () => {
    const k = createBookingsKit();
    const refundIds: string[] = [];
    for (let day = 3; day < 15; day++) {
      const { detail } = await invoicedOn(k, day);
      const r = await refundManually(k, detail.id, 10_000, `c${day}`);
      refundIds.push(r.id);
    }
    // Process every refund (the gateway answers instantly), but keep credit notes for the concurrent step.
    await k.drainer.tick();
    await k.settle();
    const queued = await outbox(k, 'credit_note.generate');
    expect(queued.length).toBeLessThanOrEqual(12);
    for (const o of k.repo.outbox)
      if (o.topic === 'credit_note.generate') o.processedAt = new Date();
    await Promise.all([...refundIds, ...refundIds].map((id) => k.creditNotes.generate(id)));
    const numbers = [...k.repo.creditNoteRows.values()].map((n) => n.number).sort();
    expect(numbers).toEqual(
      Array.from({ length: 12 }, (_, i) => `TPCN/2026-27/${String(i + 1).padStart(6, '0')}`),
    );
    expect(k.repo.creditNoteCounters.get('2026-27')).toBe(12);
    // Invoice numbers are a separate sequence.
    expect(k.repo.invoiceCounters.get('2026-27')).toBe(12);
  });

  it('gives the number back when rendering or storing fails (no gap), and the retry succeeds', async () => {
    const k = createBookingsKit();
    const a = await invoicedOn(k, 3);
    const b = await invoicedOn(k, 4);
    const ra = await refundManually(k, a.detail.id, 10_000, 'a');
    const rb = await refundManually(k, b.detail.id, 10_000, 'b');
    await k.drainer.tick();
    await k.settle();
    (k.invoiceStorage as InMemoryInvoiceStorage).failNextPut = true;
    await expect(k.creditNotes.generate(ra.id)).rejects.toThrow();
    expect(k.repo.creditNoteCounters.size).toBe(0);
    k.repo.creditNoteFault = new Error('db hiccup');
    await expect(k.creditNotes.generate(rb.id)).rejects.toThrow('db hiccup');
    await k.creditNotes.generate(rb.id);
    await k.creditNotes.generate(ra.id);
    expect((await k.repo.findCreditNoteByRefund(rb.id))?.number).toBe('TPCN/2026-27/000001');
    expect((await k.repo.findCreditNoteByRefund(ra.id))?.number).toBe('TPCN/2026-27/000002');
  });

  it('counts per Indian financial year (April to March, IST), like invoices', async () => {
    const k = createBookingsKit();
    const a = await invoicedOn(k, 3);
    const b = await invoicedOn(k, 4);
    const ra = await refundManually(k, a.detail.id, 10_000, 'a');
    const rb = await refundManually(k, b.detail.id, 10_000, 'b');
    await k.drainer.tick();
    await k.settle();
    k.time.now = new Date('2027-03-31T10:00:00Z');
    await k.creditNotes.generate(ra.id);
    k.time.now = new Date('2027-03-31T19:00:00Z'); // 1 April 00:30 IST
    await k.creditNotes.generate(rb.id);
    expect((await k.repo.findCreditNoteByRefund(ra.id))?.number).toBe('TPCN/2026-27/000001');
    expect((await k.repo.findCreditNoteByRefund(rb.id))?.number).toBe('TPCN/2027-28/000001');
    expect((await k.repo.findCreditNoteByRefund(rb.id))?.storageKey).toBe(
      'credit-notes/2027-28/TPCN-2027-28-000001.pdf',
    );
  });

  it('the credit notes of one invoice can never exceed the invoice total (refused loudly, not retried forever)', async () => {
    const k = createBookingsKit();
    captureMessage.mockClear();
    const { detail } = await invoicedOn(k, 3);
    await refundManually(k, detail.id, 60_000, 'one');
    await drain(k);
    expect([...k.repo.creditNoteRows.values()].reduce((s, n) => s + n.amountPaise, 0)).toBe(60_000);
    // The refund cap already keeps refunds within what was captured; here the INVOICE is the smaller number.
    for (const i of k.repo.invoiceRows.values()) i.taxablePaise -= 1_000;
    const second = await refundManually(k, detail.id, 40_000, 'two');
    await drain(k);
    expect(await k.repo.findCreditNoteByRefund(second.id)).toBeNull();
    expect(captureMessage).toHaveBeenCalledWith('credit note refused', expect.anything());
    expect(k.repo.creditNoteRows.size).toBe(1);
    expect(k.repo.creditNoteCounters.get('2026-27')).toBe(1); // no number burned
  });
});

describe('seller details', () => {
  it('without a seller and an invoice snapshot, nothing is issued and no number is burned (deferred, then the sweep retries)', async () => {
    const k = createBookingsKit();
    const { u, detail } = await invoicedOn(k, 3);
    // An invoice from before 0011 has no seller snapshot.
    k.repo.invoiceRows.forEach((i) => (i.sellerSnapshot = null));
    k.repo.sellerRow = null;
    await k.bookings.cancel(u, detail.id, { reason: 'x' }, {});
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    try {
      await drain(k);
      const refund = (await k.repo.listRefunds(detail.id))[0]!;
      await expect(k.creditNotes.generate(refund.id)).resolves.toBe('deferred');
      expect(k.repo.creditNoteRows.size).toBe(0);
      expect(k.repo.creditNoteCounters.size).toBe(0);
      expect(await outbox(k, 'credit_note.email')).toEqual([]);
      expect(
        warn.mock.calls.filter((c) => String(c[0]).includes('seller details are not configured')),
      ).toHaveLength(1); // once per interval, however many retries
      // The seller is configured: the sweep brings the refund back and the note is issued with number 1.
      k.repo.sellerRow = { ...TEST_SELLER, updatedBy: null, updatedAt: new Date() };
      k.time.now = new Date(k.time.now.getTime() + 31 * MIN);
      await expect(k.creditNotes.sweepMissing()).resolves.toBe(1);
      await drain(k);
      expect((await k.repo.findCreditNoteByRefund(refund.id))?.number).toBe('TPCN/2026-27/000001');
    } finally {
      warn.mockRestore();
    }
  });

  it('an invoice with a snapshot is credited with THAT seller even when the profile is empty later', async () => {
    const k = createBookingsKit();
    const { u, detail } = await invoicedOn(k, 3);
    k.repo.sellerRow = null;
    await k.bookings.cancel(u, detail.id, { reason: 'x' }, {});
    await drain(k);
    expect((await k.repo.listCreditNotes(detail.id))[0]?.sellerSnapshot).toEqual(TEST_SELLER);
  });
});

describe('sweep and reconciliation', () => {
  it('re-enqueues a processed refund whose job was lost, once per window, and the note appears', async () => {
    const k = createBookingsKit();
    const { detail } = await invoicedOn(k, 3);
    const r = await refundManually(k, detail.id, 10_000, 'lost');
    await k.drainer.tick();
    await k.settle();
    // Simulate a lost job: the outbox row is done but no note exists.
    for (const o of k.repo.outbox)
      if (o.topic === 'credit_note.generate') o.processedAt = new Date();
    expect(k.repo.creditNoteRows.size).toBe(0);
    await expect(k.creditNotes.sweepMissing()).resolves.toBe(0); // not stale yet
    k.time.now = new Date(k.time.now.getTime() + 31 * MIN);
    await expect(k.creditNotes.sweepMissing()).resolves.toBe(1);
    await expect(k.creditNotes.sweepMissing()).resolves.toBe(1);
    expect(await outbox(k, 'credit_note.generate')).toHaveLength(2); // same bucket: the second is a no-op
    await drain(k);
    expect((await k.repo.findCreditNoteByRefund(r.id))?.number).toBe('TPCN/2026-27/000001');
  });

  it('the refund.poll-stuck job runs the credit note sweep too', async () => {
    const k = createBookingsKit();
    const { detail } = await invoicedOn(k, 3);
    await refundManually(k, detail.id, 10_000, 'lost');
    await k.drainer.tick();
    await k.settle();
    for (const o of k.repo.outbox)
      if (o.topic === 'credit_note.generate') o.processedAt = new Date();
    k.time.now = new Date(k.time.now.getTime() + 31 * MIN);
    await k.ops.refundPollStuck();
    expect((await outbox(k, 'credit_note.generate')).filter((o) => !o.processedAt)).toHaveLength(1);
  });

  it('reconciliation flags a missing credit note only after 60 minutes, and a clean state is empty', async () => {
    const k = createBookingsKit();
    const { detail } = await invoicedOn(k, 3);
    await refundManually(k, detail.id, 10_000, 'late');
    await k.drainer.tick();
    await k.settle();
    for (const o of k.repo.outbox)
      if (o.topic === 'credit_note.generate') o.processedAt = new Date();
    k.time.now = new Date(k.time.now.getTime() + 45 * MIN);
    expect((await k.reconciliation.run()).run.mismatches).toEqual([]);
    k.time.now = new Date(k.time.now.getTime() + 20 * MIN); // 65 minutes since processed
    const flagged = (await k.reconciliation.run()).run;
    expect(flagged.mismatches).toMatchObject([
      {
        kind: 'credit_note_missing',
        bookingId: detail.id,
        detail: { processedMinutesAgo: expect.any(Number) },
      },
    ]);
    expect(flagged.mismatches[0]!.detail['processedMinutesAgo']).toBeGreaterThan(60);
    // Once the note exists the flag is gone.
    await k.ops.refundPollStuck();
    await drain(k);
    expect(k.repo.creditNoteRows.size).toBe(1);
    expect((await k.reconciliation.run()).run.mismatches).toEqual([]);
  });
});

describe('delivery to the customer', () => {
  it('BookingDetail lists credit notes (additive) and the owner downloads the PDF; everyone else gets a 404', async () => {
    const k = createBookingsKit();
    const { u, detail } = await invoicedOn(k, 3);
    expect((await k.bookings.get(u, detail.id)).creditNotes).toEqual([]);
    await refundManually(k, detail.id, 30_000, 'one');
    await refundManually(k, detail.id, 20_000, 'two');
    await drain(k);
    const view = await k.bookings.get(u, detail.id);
    expect(view.creditNotes).toMatchObject([
      {
        number: 'TPCN/2026-27/000001',
        amountPaise: 30_000,
        available: true,
        issuedAt: expect.any(String),
      },
      { number: 'TPCN/2026-27/000002', amountPaise: 20_000, available: true },
    ]);
    const id = view.creditNotes[0]!.id;
    const { pdf, creditNote } = await k.creditNotes.pdfFor(u.id, detail.id, id);
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(creditNote.number).toBe('TPCN/2026-27/000001');

    await rejectsWith(k.creditNotes.pdfFor(k.user().id, detail.id, id), 'BOOKING_NOT_FOUND');
    await rejectsWith(
      k.creditNotes.pdfFor(u.id, detail.id, '00000000-0000-4000-8000-000000000999'),
      'CREDIT_NOTE_NOT_AVAILABLE',
    );
    // A credit note of ANOTHER booking of the same customer is not reachable through this one.
    const other = await invoicedOn(k, 4);
    await refundManually(k, other.detail.id, 10_000, 'x');
    await drain(k);
    const foreign = (await k.repo.listCreditNotes(other.detail.id))[0]!;
    await rejectsWith(k.creditNotes.pdfFor(other.u.id, detail.id, foreign.id), 'BOOKING_NOT_FOUND');
    await rejectsWith(
      k.creditNotes.pdfFor(u.id, detail.id, foreign.id),
      'CREDIT_NOTE_NOT_AVAILABLE',
    );
    (k.invoiceStorage as InMemoryInvoiceStorage).objects.clear();
    await rejectsWith(k.creditNotes.pdfFor(u.id, detail.id, id), 'CREDIT_NOTE_NOT_AVAILABLE');
  });
});

describe('configuration', () => {
  const build = (k: BookingsKit, appEnv: 'dev' | 'staging', storage = k.invoiceStorage) => {
    const env = { ...k.env, APP_ENV: appEnv };
    return new CreditNoteService(
      k.repo,
      storage,
      k.identity.users,
      k.identity.addresses,
      k.catalog,
      env,
      new SellerProfileService(k.repo, env, k.clock),
      new MetricsService(),
      k.clock,
    );
  };

  it('without invoice storage: dev skips, staging/prod fail loudly (the job retries)', async () => {
    const k = createBookingsKit();
    const { u, detail } = await invoicedOn(k, 3);
    await k.bookings.cancel(u, detail.id, { reason: 'x' }, {});
    await k.drainer.tick();
    await k.settle();
    const refund = (await k.repo.listRefunds(detail.id))[0]!;
    const none = new NotConfiguredInvoiceStorage();
    await expect(build(k, 'dev', none).generate(refund.id)).resolves.toBe('skipped');
    await rejectsWith(build(k, 'staging', none).generate(refund.id), 'STORAGE_NOT_CONFIGURED');
    await expect(build(k, 'dev', none).sweepMissing()).resolves.toBe(0);
  });
});
