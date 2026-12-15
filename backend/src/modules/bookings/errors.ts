import { HttpException, HttpStatus } from '@nestjs/common';

const err = (status: HttpStatus, code: string, message: string, details?: unknown) =>
  new HttpException({ code, message, ...(details !== undefined ? { details } : {}) }, status);

export const bookingNotFound = () =>
  err(HttpStatus.NOT_FOUND, 'BOOKING_NOT_FOUND', 'Booking not found');
export const pujaNotBookable = () =>
  err(
    HttpStatus.CONFLICT,
    'PUJA_NOT_BOOKABLE',
    'This puja cannot be booked in this mode right now',
  );
export const slotUnavailable = () =>
  err(HttpStatus.CONFLICT, 'SLOT_UNAVAILABLE', 'That time slot is no longer available');
export const addressNotServiceable = (reason: 'no_coordinates' | 'no_pandit_in_area') =>
  err(
    HttpStatus.UNPROCESSABLE_ENTITY,
    'ADDRESS_NOT_SERVICEABLE',
    reason === 'no_coordinates'
      ? 'This address has no map location yet. Edit it and place the pin.'
      : 'We do not serve this address for this puja yet',
    { reason },
  );
export const leadTimeTooShort = (minMinutes: number) =>
  err(
    HttpStatus.UNPROCESSABLE_ENTITY,
    'LEAD_TIME_TOO_SHORT',
    'That time is too soon to book. Please pick a later slot.',
    { minLeadMinutes: minMinutes },
  );
export const quoteExpired = (quote: unknown) =>
  err(
    HttpStatus.CONFLICT,
    'QUOTE_EXPIRED',
    'The price quote expired and has been refreshed. Please review the new price.',
    { quote },
  );
export const invalidTransition = (event: string, status: string, reason: string) =>
  err(HttpStatus.CONFLICT, 'INVALID_TRANSITION', `Cannot ${event} a booking that is ${status}`, {
    event,
    status,
    reason,
  });
export const notCancellable = (status: string) =>
  err(HttpStatus.CONFLICT, 'NOT_CANCELLABLE', `A ${status} booking cannot be cancelled`, {
    status,
  });
export const alreadyPaid = () =>
  err(HttpStatus.CONFLICT, 'ALREADY_PAID', 'This booking is already paid');
export const paymentAmountMismatch = () =>
  err(
    HttpStatus.CONFLICT,
    'PAYMENT_AMOUNT_MISMATCH',
    'The captured amount does not match the booking total',
  );
export const panditUnavailable = () =>
  err(
    HttpStatus.CONFLICT,
    'PANDIT_UNAVAILABLE',
    'That pandit already has an overlapping booking or is not approved',
  );
export const panditNotFound = () =>
  err(HttpStatus.NOT_FOUND, 'PANDIT_NOT_FOUND', 'Pandit not found');
export const configPlaceholder = () =>
  err(
    HttpStatus.SERVICE_UNAVAILABLE,
    'CONFIG_PLACEHOLDER',
    'Bookings are not open yet: pricing or the refund policy is still awaiting business confirmation',
  );
export const paymentsNotConfigured = () =>
  err(HttpStatus.SERVICE_UNAVAILABLE, 'PAYMENTS_NOT_CONFIGURED', 'Payments are not configured');
export const addressNotFound = () =>
  err(HttpStatus.NOT_FOUND, 'ADDRESS_NOT_FOUND', 'Address not found');
export const familyMemberNotFound = () =>
  err(HttpStatus.NOT_FOUND, 'FAMILY_MEMBER_NOT_FOUND', 'Family member not found');
export const paymentNotFound = () =>
  err(HttpStatus.NOT_FOUND, 'PAYMENT_NOT_FOUND', 'Payment not found');
export const cityBandNotFound = () =>
  err(HttpStatus.NOT_FOUND, 'CITY_BAND_NOT_FOUND', 'City band not found');
export const cityBandExists = () =>
  err(HttpStatus.CONFLICT, 'CITY_BAND_EXISTS', 'An active band already uses this match');
export const surgeNotFound = () =>
  err(HttpStatus.NOT_FOUND, 'FESTIVAL_SURGE_NOT_FOUND', 'Festival surge not found');
export const muhuratNotFound = () =>
  err(HttpStatus.NOT_FOUND, 'SHUBH_MUHURAT_NOT_FOUND', 'Shubh Muhurat not found');
export const badReference = (what: string) =>
  err(HttpStatus.BAD_REQUEST, 'BAD_REFERENCE', `Unknown ${what}`);
export const validationError = (message: string, details?: unknown) =>
  err(HttpStatus.BAD_REQUEST, 'VALIDATION_ERROR', message, details);
export const configInvalid = (issues: { path: string; message: string }[]) =>
  err(HttpStatus.BAD_REQUEST, 'VALIDATION_ERROR', 'Configuration is not valid', issues);
export const configMissing = (what: string) =>
  err(HttpStatus.SERVICE_UNAVAILABLE, 'CONFIG_MISSING', `No active ${what}`);
export const paymentProviderError = (code: string, message: string) =>
  err(
    HttpStatus.BAD_GATEWAY,
    'PAYMENT_PROVIDER_ERROR',
    'The payment gateway rejected the request',
    {
      providerCode: code,
      providerMessage: message.slice(0, 200),
    },
  );
export const paymentProviderUnavailable = () =>
  err(
    HttpStatus.SERVICE_UNAVAILABLE,
    'PAYMENT_PROVIDER_UNAVAILABLE',
    'The payment gateway is not reachable right now. Please try again shortly.',
  );
export const webhookSignatureInvalid = () =>
  err(HttpStatus.BAD_REQUEST, 'WEBHOOK_SIGNATURE_INVALID', 'Invalid webhook signature');
export const webhookPayloadInvalid = () =>
  err(HttpStatus.BAD_REQUEST, 'WEBHOOK_PAYLOAD_INVALID', 'Webhook body is not valid');
export const paymentSignatureInvalid = () =>
  err(HttpStatus.BAD_REQUEST, 'PAYMENT_SIGNATURE_INVALID', 'Payment signature is not valid');
export const webhookEventNotFound = () =>
  err(HttpStatus.NOT_FOUND, 'WEBHOOK_EVENT_NOT_FOUND', 'Webhook event not found');
export const refundNotFound = () =>
  err(HttpStatus.NOT_FOUND, 'REFUND_NOT_FOUND', 'Refund not found');
export const refundExceedsCaptured = () =>
  err(
    HttpStatus.CONFLICT,
    'REFUND_EXCEEDS_CAPTURED',
    'Refunds would exceed the amount captured for this payment',
  );
export const refundNotPending = (status: string) =>
  err(HttpStatus.CONFLICT, 'REFUND_NOT_PENDING', `A ${status} refund is not waiting for approval`, {
    status,
  });
export const nothingToRefund = () =>
  err(HttpStatus.CONFLICT, 'NOTHING_TO_REFUND', 'This booking has no captured payment to refund');
export const invoiceNotAvailable = () =>
  err(HttpStatus.NOT_FOUND, 'INVOICE_NOT_AVAILABLE', 'No invoice is available for this booking');
/** Prod only (like CONFIG_PLACEHOLDER): no paid booking while there is no seller to put on the invoice. */
export const sellerNotConfigured = () =>
  err(
    HttpStatus.SERVICE_UNAVAILABLE,
    'SELLER_NOT_CONFIGURED',
    'Bookings are not open yet: the seller details for GST invoices have not been set up',
  );
export const creditNoteNotAvailable = () =>
  err(HttpStatus.NOT_FOUND, 'CREDIT_NOTE_NOT_AVAILABLE', 'This credit note is not available');
