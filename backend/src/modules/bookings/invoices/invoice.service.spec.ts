import type { Env } from '../../../config/env.schema.js';
import { MetricsService } from '../../../metrics/metrics.service.js';
import { createBookingsKit, type BookingsKit } from '../testing/kit.js';
import { InvoiceService } from './invoice.service.js';
import { type InMemoryInvoiceStorage, NotConfiguredInvoiceStorage } from './invoice-storage.js';

const code = (err: unknown) => (err as { response?: { code?: string } }).response?.code;
const rejectsWith = (p: Promise<unknown>, expected: string) =>
  expect(p).rejects.toSatisfy((e: unknown) => code(e) === expected);

const SELLER = {
  SELLER_LEGAL_NAME: 'Tredeva Test Pvt Ltd',
  SELLER_GSTIN: '29ABCDE1234F1Z5',
  SELLER_ADDRESS: '1 Test Street, Bengaluru',
  SELLER_STATE: 'Karnataka',
};

const kitWithSeller = () => createBookingsKit({ env: SELLER });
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

    it('refuses to issue an invoice without the seller details outside dev; dev uses a marked placeholder', async () => {
      const k = createBookingsKit(); // no SELLER_*
      const { detail } = await paidOn(k, 3);
      await rejectsWith(
        build(k, { APP_ENV: 'prod' }).generate(detail.id),
        'INVOICE_SELLER_NOT_CONFIGURED',
      );
      expect(k.repo.invoiceCounters.size).toBe(0);
      await expect(build(k, {}).generate(detail.id)).resolves.toBe('created');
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
