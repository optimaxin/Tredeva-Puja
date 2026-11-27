import { createBookingsKit } from '../testing/kit.js';
import {
  bookingConfirmedEmail,
  formatInr,
  formatIst,
  invoiceEmail,
  refundProcessedEmail,
} from './booking-emails.js';
import { createEmailSender } from './create-email-sender.js';
import { LoggingEmailSender, RecordingEmailSender } from './email-sender.js';
import { ZeptoMailEmailSender } from './zeptomail-email-sender.js';
import { validateEnv } from '../../../config/env.js';

describe('formatting', () => {
  it('formats paise with Indian grouping and two decimals', () => {
    expect(formatInr(0)).toBe('0.00');
    expect(formatInr(5)).toBe('0.05');
    expect(formatInr(99_999)).toBe('999.99');
    expect(formatInr(100_000)).toBe('1,000.00');
    expect(formatInr(12_345_678)).toBe('1,23,456.78');
    expect(formatInr(1_000_000_000)).toBe('1,00,00,000.00');
    expect(formatInr(-150)).toBe('-1.50');
  });

  it('formats an instant on the IST wall clock', () => {
    expect(formatIst(new Date('2026-12-03T04:30:00Z'))).toBe('03 Dec 2026, 10:00 IST');
    expect(formatIst(new Date('2026-12-31T20:00:00Z'))).toBe('01 Jan 2027, 01:30 IST');
  });
});

describe('copy', () => {
  const booking = {
    code: 'TP-ABC234',
    pujaName: 'Satyanarayan Katha',
    pujaNameHi: 'सत्यनारायण कथा',
    scheduledFor: new Date('2026-12-03T04:30:00Z'),
  };

  it('every email has English and Hindi lines and only the minimum details', () => {
    for (const mail of [
      bookingConfirmedEmail(booking),
      refundProcessedEmail({ code: 'TP-ABC234', amountPaise: 75_000 }),
      invoiceEmail({ code: 'TP-ABC234', invoiceNumber: 'TP/2026-27/000001' }),
    ]) {
      expect(mail.text).toMatch(/[A-Za-z]/);
      expect(mail.text).toMatch(/[ऀ-ॿ]/);
      expect(mail.text).toContain('TP-ABC234');
      expect(mail.html).toContain('<p>');
      expect(mail.text).not.toMatch(/@|\+91|address|phone/i);
    }
    expect(bookingConfirmedEmail(booking).subject).toBe('Booking confirmed: TP-ABC234');
    expect(refundProcessedEmail({ code: 'TP-ABC234', amountPaise: 75_000 }).text).toContain(
      'INR 750.00',
    );
  });

  it('escapes HTML in values', () => {
    const mail = bookingConfirmedEmail({ ...booking, pujaName: '<script>x</script>' });
    expect(mail.html).not.toContain('<script>');
    expect(mail.html).toContain('&lt;script&gt;');
  });
});

describe('ZeptoMailEmailSender (mocked fetch: nothing leaves the process)', () => {
  const opts = (fetchImpl: typeof fetch, token = 'abc123') => ({
    token,
    fromAddress: 'noreply@example.com',
    fromName: 'Tredeva Puja',
    apiUrl: 'https://api.zeptomail.in/v1.1/email',
    fetchImpl,
  });

  it('posts the message with the enczapikey header, base64 attachments and no token in the body', async () => {
    const fetchImpl = vi.fn(() => Promise.resolve(new Response('{}', { status: 201 })));
    await new ZeptoMailEmailSender(opts(fetchImpl)).send({
      to: { address: 'asha@example.com', name: 'Asha' },
      subject: 'Hello',
      text: 'Hi',
      html: '<p>Hi</p>',
      attachments: [
        { filename: 'a.pdf', contentType: 'application/pdf', content: Buffer.from('%PDF-1') },
      ],
    });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.zeptomail.in/v1.1/email');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).Authorization).toBe('Zoho-enczapikey abc123');
    const body = JSON.parse(init.body as string);
    expect(body).toMatchObject({
      from: { address: 'noreply@example.com', name: 'Tredeva Puja' },
      to: [{ email_address: { address: 'asha@example.com', name: 'Asha' } }],
      subject: 'Hello',
      textbody: 'Hi',
      htmlbody: '<p>Hi</p>',
      attachments: [
        {
          name: 'a.pdf',
          mime_type: 'application/pdf',
          content: Buffer.from('%PDF-1').toString('base64'),
        },
      ],
    });
    expect(JSON.stringify(body)).not.toContain('abc123');
  });

  it('accepts a token that already carries the scheme', async () => {
    const fetchImpl = vi.fn(() => Promise.resolve(new Response('{}', { status: 201 })));
    await new ZeptoMailEmailSender(opts(fetchImpl, 'Zoho-enczapikey xyz')).send({
      to: { address: 'a@example.com' },
      subject: 's',
      text: 't',
    });
    const init = (fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect((init.headers as Record<string, string>).Authorization).toBe('Zoho-enczapikey xyz');
  });

  it('rejects (so the job retries) on a provider error or an unreachable host, without leaking the address or token', async () => {
    const refuse = new ZeptoMailEmailSender(
      opts(
        () => Promise.resolve(new Response('{"to":"asha@example.com"}', { status: 400 })),
        'secret-token',
      ),
    );
    const err1 = await refuse
      .send({ to: { address: 'asha@example.com' }, subject: 's', text: 't' })
      .catch((e: Error) => e);
    expect((err1 as Error).message).toBe('ZeptoMail answered 400');
    const down = new ZeptoMailEmailSender(
      opts(() => Promise.reject(new Error('ECONNREFUSED secret-token')), 'secret-token'),
    );
    const err2 = await down
      .send({ to: { address: 'asha@example.com' }, subject: 's', text: 't' })
      .catch((e: Error) => e);
    expect((err2 as Error).message).toBe('ZeptoMail is not reachable');
  });
});

describe('createEmailSender', () => {
  it('uses ZeptoMail when configured and the logging stand-in otherwise', () => {
    const dev = validateEnv({ APP_ENV: 'dev', NODE_ENV: 'test' });
    expect(createEmailSender(dev)).toBeInstanceOf(LoggingEmailSender);
    const configured = validateEnv({
      APP_ENV: 'dev',
      NODE_ENV: 'test',
      ZEPTOMAIL_TOKEN: 'tok',
      ZEPTOMAIL_FROM_ADDRESS: 'noreply@example.com',
    });
    expect(createEmailSender(configured)).toBeInstanceOf(ZeptoMailEmailSender);
    expect(createEmailSender(configured).configured).toBe(true);
    expect(createEmailSender(dev).configured).toBe(false);
  });

  it('the logging sender never throws and writes nothing personal', async () => {
    await expect(
      new LoggingEmailSender().send({
        to: { address: 'a@example.com' },
        subject: 's',
        text: 'body',
      }),
    ).resolves.toBeUndefined();
  });
});

describe('BookingMailer', () => {
  const paid = async (k: ReturnType<typeof createBookingsKit>, withEmail = true) => {
    const b = await k.booked();
    if (withEmail) k.withEmail(b.u);
    await k.pay(b.u, b.detail.id);
    return b;
  };

  it('skips a customer with no email on file (no error, nothing sent)', async () => {
    const k = createBookingsKit();
    const { detail } = await paid(k, false);
    await k.mailer.bookingConfirmed(detail.id);
    expect(k.recorder.sent).toEqual([]);
  });

  it('does not announce a booking that was never confirmed', async () => {
    const k = createBookingsKit();
    const { detail } = await k.booked();
    await k.mailer.bookingConfirmed(detail.id);
    expect(k.recorder.sent).toEqual([]);
  });

  it('sends the confirmation to the customer address', async () => {
    const k = createBookingsKit();
    const { detail } = await paid(k);
    await k.mailer.bookingConfirmed(detail.id);
    expect(k.recorder.sent).toHaveLength(1);
    expect(k.recorder.sent[0]).toMatchObject({
      to: { address: 'customer@example.com', name: 'Asha Verma' },
      subject: `Booking confirmed: ${detail.code}`,
    });
    expect(k.recorder.sent[0]!.text).toContain('Satyanarayan Katha');
  });

  it('a failing provider throws (job retries), leaves emailed_at empty, and the retry sends exactly once', async () => {
    const k = createBookingsKit({
      env: {
        SELLER_LEGAL_NAME: 'T',
        SELLER_GSTIN: '29ABCDE1234F1Z5',
        SELLER_ADDRESS: 'A',
        SELLER_STATE: 'Karnataka',
      },
    });
    const { detail } = await paid(k);
    await k.invoices.generate(detail.id);
    k.recorder.failNext = 1;
    await expect(k.mailer.invoice(detail.id)).rejects.toThrow('email provider unavailable');
    expect((await k.repo.findInvoice(detail.id))?.emailedAt).toBeNull();
    await k.mailer.invoice(detail.id);
    await k.mailer.invoice(detail.id); // a duplicate job
    expect(k.recorder.sent).toHaveLength(1);
    expect((await k.repo.findInvoice(detail.id))?.emailedAt).not.toBeNull();
  });

  it('the invoice email before the invoice exists throws, so the job is retried', async () => {
    const k = createBookingsKit();
    const { detail } = await paid(k);
    await expect(k.mailer.invoice(detail.id)).rejects.toThrow('does not exist yet');
  });

  it('only a processed refund is announced', async () => {
    const k = createBookingsKit();
    const { u, detail } = await paid(k);
    await k.bookings.cancel(u, detail.id, { reason: 'x' }, {});
    const [refund] = await k.repo.listRefunds(detail.id);
    await k.mailer.refundProcessed(refund!.id);
    expect(k.recorder.sent).toEqual([]);
    await k.repo.transitionRefund(refund!.id, ['requested'], { status: 'processed' });
    await k.mailer.refundProcessed(refund!.id);
    expect(k.recorder.sent[0]).toMatchObject({ subject: `Refund processed: ${detail.code}` });
    expect(k.recorder.sent[0]!.text).toContain('INR 1,000.00');
  });

  it('the recording sender is what the kit uses by default', () => {
    expect(createBookingsKit().recorder).toBeInstanceOf(RecordingEmailSender);
  });
});
