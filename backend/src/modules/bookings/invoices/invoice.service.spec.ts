import { Logger } from '@nestjs/common';
import type { Env } from '../../../config/env.schema.js';
import { MetricsService } from '../../../metrics/metrics.service.js';
import { SellerProfileService } from '../seller/seller-profile.service.js';
import { createBookingsKit, TEST_SELLER, type BookingsKit } from '../testing/kit.js';
import { InvoiceService } from './invoice.service.js';
import { type InMemoryInvoiceStorage, NotConfiguredInvoiceStorage } from './invoice-storage.js';

const code = (err: unknown) => (err as { response?: { code?: string } }).response?.code;
const rejectsWith = (p: Promise<unknown>, expected: string) =>
  expect(p).rejects.toSatisfy((e: unknown) => code(e) === expected);

/** The kit seeds a complete admin-managed seller profile (Karnataka) by default. */
const kitWithSeller = () => createBookingsKit();
const outbox = (k: BookingsKit, topic: string) => k.repo.listOutbox({ topic });

/** A paid (confirmed) booking whose slot is `day` December 2026. */
async function paidOn(k: BookingsKit, day: number, address: Record<string, string> = {}) {
  const u = k.withEmail(k.user());
  const a = k.address(u.id, address);
  if (k.repo.pandits.size === 0) k.repo.seedPandit({ specializations: ['satyanarayan-katha'] });
  const detail = await k.bookings.create(
    u,
    k.offlineBody(a.id, {
      scheduledFor: new Date(`2026-12-${String(day).padStart(2, '0')}T04:30:00.000Z`),
    }),
    {},
  );
  await k.pay(u, detail.id);
  return { u, detail };
}

describe('InvoiceService.generate', () => {
  it('does nothing for a booking that is not confirmed', async () => {
    const k = kitWithSeller();
    const { detail } = await k.booked();
    await expect(k.invoices.generate(detail.id)).resolves.toBe('skipped');
    expect(k.repo.invoiceRows.size).toBe(0);
    await expect(k.invoices.generate('00000000-0000-4000-8000-000000000999')).resolves.toBe(
      'skipped',
    );
  });

  it('issues TP/<FY>/<6 digits>, stores a PDF, splits CGST+SGST in the seller state and queues the email', async () => {
    const k = kitWithSeller();
    const { detail } = await paidOn(k, 3);
    await expect(k.invoices.generate(detail.id)).resolves.toBe('created');
    const invoice = (await k.repo.findInvoice(detail.id))!;
    expect(invoice.number).toBe('TP/2026-27/000001');
    expect(invoice).toMatchObject({
      taxablePaise: detail.quote.taxablePaise,
      gstPaise: detail.quote.gstPaise,
      igstPaise: 0,
      storageKey: '2026-27/TP-2026-27-000001.pdf',
    });
    expect(invoice.cgstPaise + invoice.sgstPaise).toBe(detail.quote.gstPaise);
    expect(invoice.cgstPaise).toBeGreaterThan(0);
    const stored = (k.invoiceStorage as InMemoryInvoiceStorage).objects.get(invoice.storageKey)!;
    expect(stored.subarray(0, 5).toString()).toBe('%PDF-');
    expect(await outbox(k, 'invoice.email')).toMatchObject([
      { payload: { bookingId: detail.id }, dedupeKey: `invoice-email:${detail.id}` },
    ]);
    expect((await k.metrics.invoicesGenerated.get()).values[0]?.value).toBe(1);
  });

  it('a customer in another state gets IGST', async () => {
    const k = kitWithSeller();
    const { detail } = await paidOn(k, 3, { state: 'Kerala', city: 'Kochi', pincode: '682001' });
    await k.invoices.generate(detail.id);
    const invoice = (await k.repo.findInvoice(detail.id))!;
    expect(invoice).toMatchObject({ cgstPaise: 0, sgstPaise: 0, igstPaise: detail.quote.gstPaise });
  });

  it('an online booking without an address uses the default address state, else IGST', async () => {
    const k = kitWithSeller();
    k.repo.seedPandit({ specializations: ['satyanarayan-katha'] });
    const withDefault = k.withEmail(k.user());
    k.address(withDefault.id, { state: 'Karnataka' }); // default address in the seller's state
    const noAddress = k.withEmail(k.user());
    const online = {
      pujaTypeId: k.puja.id,
      mode: 'online' as const,
      scheduledFor: new Date('2026-12-03T04:30:00.000Z'),
      language: 'hi',
      tier: 'standard' as const,
    };
    const a = await k.bookings.create(withDefault, online, {});
    const b = await k.bookings.create(
      noAddress,
      { ...online, scheduledFor: new Date('2026-12-04T04:30:00.000Z') },
      {},
    );
    await k.pay(withDefault, a.id);
    await k.pay(noAddress, b.id);
    await k.invoices.generate(a.id);
    await k.invoices.generate(b.id);
    expect(await k.repo.findInvoice(a.id)).toMatchObject({ igstPaise: 0 });
    expect((await k.repo.findInvoice(a.id))!.cgstPaise).toBeGreaterThan(0);
    expect(await k.repo.findInvoice(b.id)).toMatchObject({ cgstPaise: 0, sgstPaise: 0 });
    expect((await k.repo.findInvoice(b.id))!.igstPaise).toBe(b.quote.gstPaise);
  });

  it('is idempotent: regenerating never takes a second number or sends a second email job', async () => {
    const k = kitWithSeller();
    const { detail } = await paidOn(k, 3);
    await k.invoices.generate(detail.id);
    await expect(k.invoices.generate(detail.id)).resolves.toBe('exists');
    await expect(k.invoices.generate(detail.id)).resolves.toBe('exists');
    expect(k.repo.invoiceRows.size).toBe(1);
    expect(k.repo.invoiceCounters.get('2026-27')).toBe(1);
    expect(await outbox(k, 'invoice.email')).toHaveLength(1);
    // The next booking continues the sequence with no gap.
    const next = await paidOn(k, 4);
    await k.invoices.generate(next.detail.id);
    expect((await k.repo.findInvoice(next.detail.id))?.number).toBe('TP/2026-27/000002');
  });

  it('numbers are unique and gapless when ten invoices are generated at once', async () => {
    const k = kitWithSeller();
    const ids: string[] = [];
    for (let day = 3; day < 13; day++) ids.push((await paidOn(k, day)).detail.id);
    // Generate every invoice twice, all at the same time.
    await Promise.all([...ids, ...ids].map((id) => k.invoices.generate(id)));
    const numbers = [...k.repo.invoiceRows.values()].map((i) => i.number).sort();
    expect(numbers).toEqual(
      Array.from({ length: 10 }, (_, i) => `TP/2026-27/${String(i + 1).padStart(6, '0')}`),
    );
    expect(k.repo.invoiceCounters.get('2026-27')).toBe(10);
  });

  it('gives the number back when rendering or storing fails (no gap), and the retry succeeds', async () => {
    const k = kitWithSeller();
    const first = await paidOn(k, 3);
    (k.invoiceStorage as InMemoryInvoiceStorage).failNextPut = true;
    await expect(k.invoices.generate(first.detail.id)).rejects.toThrow();
    expect(await k.repo.findInvoice(first.detail.id)).toBeNull();
    expect(k.repo.invoiceCounters.get('2026-27')).toBeUndefined();
    expect(await outbox(k, 'invoice.email')).toEqual([]);
    await k.invoices.generate(first.detail.id);
    expect((await k.repo.findInvoice(first.detail.id))?.number).toBe('TP/2026-27/000001');
    // Same for a fault after the number was taken but before anything was stored.
    const second = await paidOn(k, 4);
    k.repo.invoiceFault = new Error('db hiccup');
    await expect(k.invoices.generate(second.detail.id)).rejects.toThrow('db hiccup');
    await k.invoices.generate(second.detail.id);
    expect((await k.repo.findInvoice(second.detail.id))?.number).toBe('TP/2026-27/000002');
  });

  it('counts per Indian financial year (April to March, IST)', async () => {
    const k = kitWithSeller();
    const a = await paidOn(k, 3);
    const b = await paidOn(k, 4);
    k.time.now = new Date('2027-03-31T10:00:00Z'); // 31 March, 15:30 IST: still 2026-27
    await k.invoices.generate(a.detail.id);
    k.time.now = new Date('2027-03-31T19:00:00Z'); // 1 April, 00:30 IST: 2027-28
    await k.invoices.generate(b.detail.id);
    expect((await k.repo.findInvoice(a.detail.id))?.number).toBe('TP/2026-27/000001');
    expect((await k.repo.findInvoice(b.detail.id))?.number).toBe('TP/2027-28/000001');
  });

  describe('configuration', () => {
    const build = (k: BookingsKit, env: Partial<Env>, storage = k.invoiceStorage) =>
      new InvoiceService(
        k.repo,
        storage,
        k.identity.users,
        k.identity.addresses,
        k.catalog,
        { ...k.env, ...env },
        new SellerProfileService(k.repo, { ...k.env, ...env }, k.clock),
        new MetricsService(),
        k.clock,
      );

    it('without storage in dev it does not generate (and logs); in staging/prod it fails loudly', async () => {
      const k = kitWithSeller();
      const { detail } = await paidOn(k, 3);
      const none = new NotConfiguredInvoiceStorage();
      await expect(build(k, {}, none).generate(detail.id)).resolves.toBe('skipped');
      expect(await k.repo.findInvoice(detail.id)).toBeNull();
      await rejectsWith(
        build(k, { APP_ENV: 'staging' }, none).generate(detail.id),
        'STORAGE_NOT_CONFIGURED',
      );
    });

    it('stores the seller it printed on the invoice (a snapshot, so a later edit never rewrites it)', async () => {
      const k = kitWithSeller();
      const { detail } = await paidOn(k, 3);
      await k.invoices.generate(detail.id);
      expect((await k.repo.findInvoice(detail.id))?.sellerSnapshot).toEqual(TEST_SELLER);
    });

    it('reads the seller state from the DB profile: CGST+SGST only for customers in THAT state', async () => {
      const k = createBookingsKit({ seller: { ...TEST_SELLER, state: 'Kerala' } });
      const { detail } = await paidOn(k, 3); // Karnataka customer, Kerala seller
      await k.invoices.generate(detail.id);
      expect(await k.repo.findInvoice(detail.id)).toMatchObject({
        cgstPaise: 0,
        sgstPaise: 0,
        igstPaise: detail.quote.gstPaise,
      });
    });

    it('the DB profile wins over the env fallback; the env fallback works while the DB has nothing', async () => {
      const fallback = {
        SELLER_LEGAL_NAME: 'Env Seller',
        SELLER_GSTIN: '27ABCDE1234F1Z5',
        SELLER_ADDRESS: '2 Env Road, Pune',
        SELLER_STATE: 'Maharashtra',
      };
      const fromDb = createBookingsKit({ env: fallback });
      const a = await paidOn(fromDb, 3);
      await fromDb.invoices.generate(a.detail.id);
      expect((await fromDb.repo.findInvoice(a.detail.id))?.sellerSnapshot?.legalName).toBe(
        TEST_SELLER.legalName,
      );

      const fromEnv = createBookingsKit({ env: fallback, seller: false });
      const b = await paidOn(fromEnv, 3);
      await fromEnv.invoices.generate(b.detail.id);
      expect((await fromEnv.repo.findInvoice(b.detail.id))?.sellerSnapshot).toEqual({
        legalName: 'Env Seller',
        gstin: '27ABCDE1234F1Z5',
        address: '2 Env Road, Pune',
        state: 'Maharashtra',
      });
      // Maharashtra seller, Karnataka customer: IGST.
      expect((await fromEnv.repo.findInvoice(b.detail.id))?.igstPaise).toBe(
        b.detail.quote.gstPaise,
      );
    });

    it('without ANY seller (DB empty, env incomplete) nothing is issued and no number is burned, in every environment', async () => {
      const half = { SELLER_LEGAL_NAME: 'Only A Name' }; // a half-configured env is not a seller
      for (const appEnv of ['dev', 'prod'] as const) {
        const k = createBookingsKit({ seller: false, env: half });
        const { detail } = await paidOn(k, 3);
        const svc = build(k, { APP_ENV: appEnv });
        await expect(svc.generate(detail.id)).resolves.toBe('deferred');
        await expect(svc.generate(detail.id)).resolves.toBe('deferred');
        expect(k.repo.invoiceRows.size).toBe(0);
        expect(k.repo.invoiceCounters.size).toBe(0);
        expect(await outbox(k, 'invoice.email')).toEqual([]);
        // The seller is saved later: the SAME booking now gets number 000001 (nothing was burned while waiting).
        k.repo.sellerRow = { ...TEST_SELLER, updatedBy: null, updatedAt: new Date() };
        await expect(svc.generate(detail.id)).resolves.toBe('created');
        expect((await k.repo.findInvoice(detail.id))?.number).toBe('TP/2026-27/000001');
      }
    });

    it('the sweep keeps re-enqueueing a deferred invoice, and the warning is logged once per interval', async () => {
      const k = createBookingsKit({ seller: false });
      const { detail } = await paidOn(k, 3);
      const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      try {
        for (let i = 0; i < 5; i++) await k.invoices.generate(detail.id);
        const sellerWarnings = () =>
          warn.mock.calls.filter((c) => String(c[0]).includes('seller details are not configured'));
        expect(sellerWarnings()).toHaveLength(1);
        k.time.now = new Date(k.time.now.getTime() + 16 * 60_000);
        await k.invoices.generate(detail.id);
        expect(sellerWarnings()).toHaveLength(2);
        // Still a confirmed booking without an invoice: the sweep brings it back.
        k.time.now = new Date(k.time.now.getTime() + 31 * 60_000);
        await expect(k.invoices.sweepMissing()).resolves.toBe(1);
      } finally {
        warn.mockRestore();
      }
    });
  });
});

describe('invoice delivery', () => {
  it('streams the PDF to the owner only; everyone else and "not yet" are 404', async () => {
    const k = kitWithSeller();
    const { u, detail } = await paidOn(k, 3);
    await rejectsWith(k.invoices.pdfFor(u.id, detail.id), 'INVOICE_NOT_AVAILABLE');
    await k.invoices.generate(detail.id);
    const { pdf, invoice } = await k.invoices.pdfFor(u.id, detail.id);
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(invoice.number).toBe('TP/2026-27/000001');
    await rejectsWith(k.invoices.pdfFor(k.user().id, detail.id), 'BOOKING_NOT_FOUND');
    (k.invoiceStorage as InMemoryInvoiceStorage).objects.clear();
    await rejectsWith(k.invoices.pdfFor(u.id, detail.id), 'INVOICE_NOT_AVAILABLE');
  });

  it('BookingDetail reports the invoice once it exists', async () => {
    const k = kitWithSeller();
    const { u, detail } = await paidOn(k, 3);
    await k.invoices.generate(detail.id);
    expect(await k.bookings.get(u, detail.id)).toMatchObject({
      invoiceAvailable: true,
      invoiceUrl: `/bookings/${detail.id}/invoice`,
    });
  });

  it('the payment_captured transition queues invoice.generate and booking.confirmed; the jobs produce the invoice and both emails', async () => {
    const k = kitWithSeller();
    const { detail } = await paidOn(k, 3);
    expect((await k.repo.listOutbox()).map((o) => o.topic)).toEqual(
      expect.arrayContaining(['invoice.generate', 'booking.confirmed']),
    );
    for (let i = 0; i < 3; i++) {
      await k.drainer.tick();
      await k.settle();
    }
    expect((await k.repo.findInvoice(detail.id))?.emailedAt).not.toBeNull();
    const subjects = k.recorder.sent.map((m) => m.subject);
    expect(subjects).toContain(`Booking confirmed: ${detail.code}`);
    expect(subjects).toContain('Your invoice TP/2026-27/000001');
    const withPdf = k.recorder.sent.find((m) => m.attachments?.length)!;
    expect(withPdf.attachments![0]).toMatchObject({
      filename: 'TP-2026-27-000001.pdf',
      contentType: 'application/pdf',
    });
    expect(withPdf.attachments![0]!.content.subarray(0, 5).toString()).toBe('%PDF-');
  });
});
