import { HttpException, HttpStatus } from '@nestjs/common';

const err = (status: HttpStatus, code: string, message: string, details?: unknown) =>
  new HttpException({ code, message, ...(details !== undefined ? { details } : {}) }, status);

export const templeNotFound = () =>
  err(HttpStatus.NOT_FOUND, 'TEMPLE_NOT_FOUND', 'Temple not found');
export const templeSlugTaken = () =>
  err(HttpStatus.CONFLICT, 'TEMPLE_SLUG_TAKEN', 'Another temple already uses this slug');
/** The temple is not `active` with an `activated` linked account (the `bookable_temples` view). */
export const templeNotBookable = () =>
  err(
    HttpStatus.CONFLICT,
    'TEMPLE_NOT_BOOKABLE',
    'This temple cannot accept offerings or bookings right now',
  );
/** Activating (or creating a linked account) with onboarding steps missing: `details.missing` lists them. */
export const templeNotReady = (missing: string[]) =>
  err(HttpStatus.CONFLICT, 'TEMPLE_NOT_READY', 'Onboarding is not complete for this temple', {
    missing,
  });
export const offeringNotFound = () =>
  err(HttpStatus.NOT_FOUND, 'OFFERING_NOT_FOUND', 'Offering not found');
export const offeringSlugTaken = () =>
  err(
    HttpStatus.CONFLICT,
    'OFFERING_SLUG_TAKEN',
    'This temple already has an offering with that slug',
  );
export const offeringAmountInvalid = (reason: string, range?: { min: number; max: number }) =>
  err(
    HttpStatus.UNPROCESSABLE_ENTITY,
    'OFFERING_AMOUNT_INVALID',
    'That amount is not allowed for this offering',
    { reason, ...(range ? { minPaise: range.min, maxPaise: range.max } : {}) },
  );
export const chadawaQuoteNotFound = () =>
  err(HttpStatus.NOT_FOUND, 'CHADAWA_QUOTE_NOT_FOUND', 'Quote not found');
export const chadawaNotFound = () =>
  err(HttpStatus.NOT_FOUND, 'CHADAWA_NOT_FOUND', 'Offering not found');
export const quoteExpired = (quote: unknown) =>
  err(
    HttpStatus.CONFLICT,
    'QUOTE_EXPIRED',
    'The quote expired and has been refreshed. Please review the new price.',
    { quote },
  );
export const chadawaAlreadyPaid = () =>
  err(HttpStatus.CONFLICT, 'ALREADY_PAID', 'This offering is already paid');
export const receiptNotAvailable = () =>
  err(HttpStatus.NOT_FOUND, 'RECEIPT_NOT_AVAILABLE', 'No receipt is available for this offering');
export const chadawaNotRefundable = (status: string) =>
  err(HttpStatus.CONFLICT, 'CHADAWA_NOT_REFUNDABLE', `A ${status} offering cannot be refunded`, {
    status,
  });
/** The transfer could not be reversed, so NO refund was issued (decision 8). */
export const transferReversalFailed = (reason: string) =>
  err(
    HttpStatus.BAD_GATEWAY,
    'TRANSFER_REVERSAL_FAILED',
    'The transfer to the temple could not be reversed, so the refund was not issued',
    { reason: reason.slice(0, 200) },
  );
/** Provider text is sanitised: a short code and a trimmed description, never raw bodies or credentials. */
export const linkedAccountError = (code: string, message: string) =>
  err(
    HttpStatus.BAD_GATEWAY,
    'LINKED_ACCOUNT_ERROR',
    'The payment gateway rejected the linked account request',
    {
      providerCode: code.slice(0, 80),
      providerMessage: message.slice(0, 200),
    },
  );
export const linkedAccountExists = () =>
  err(HttpStatus.CONFLICT, 'LINKED_ACCOUNT_EXISTS', 'This temple already has a linked account');
export const linkedAccountMissing = () =>
  err(HttpStatus.CONFLICT, 'LINKED_ACCOUNT_MISSING', 'This temple has no linked account yet');
export const routeNotConfigured = () =>
  err(HttpStatus.SERVICE_UNAVAILABLE, 'ROUTE_NOT_CONFIGURED', 'Razorpay Route is not configured');
export const routeUnavailable = () =>
  err(
    HttpStatus.SERVICE_UNAVAILABLE,
    'ROUTE_UNAVAILABLE',
    'The payment gateway is not reachable right now. Please try again shortly.',
  );
export const documentRequired = () =>
  err(
    HttpStatus.BAD_REQUEST,
    'UNSUPPORTED_FILE_TYPE',
    'Send the file as the request body (PDF, JPEG, PNG or WebP)',
  );
export const unsupportedFileType = () =>
  err(
    HttpStatus.BAD_REQUEST,
    'UNSUPPORTED_FILE_TYPE',
    'Only PDF, JPEG, PNG and WebP files are accepted',
  );
export const documentNotFound = () =>
  err(HttpStatus.NOT_FOUND, 'TEMPLE_DOCUMENT_NOT_FOUND', 'This temple has no trust document yet');
export const bankNotOnFile = () =>
  err(HttpStatus.CONFLICT, 'BANK_NOT_ON_FILE', 'Save the temple bank details first');
export const bankHolderMismatch = () =>
  err(
    HttpStatus.CONFLICT,
    'BANK_HOLDER_MISMATCH',
    'The bank account holder name must match the temple legal name before it can be verified',
  );
export const streamUrlRejected = () =>
  err(HttpStatus.UNPROCESSABLE_ENTITY, 'STREAM_URL_REJECTED', 'This stream URL is not allowed');
export const configInvalid = (issues: { path: string; message: string }[]) =>
  err(HttpStatus.BAD_REQUEST, 'VALIDATION_ERROR', 'Configuration is not valid', issues);
export const configMissing = () =>
  err(HttpStatus.SERVICE_UNAVAILABLE, 'CONFIG_MISSING', 'No active chadawa configuration');
export const badReference = (what: string) =>
  err(HttpStatus.BAD_REQUEST, 'BAD_REFERENCE', `Unknown ${what}`);
export const offeringInUse = (message: string) =>
  err(HttpStatus.CONFLICT, 'OFFERING_IN_USE', message);
export const validationError = (message: string) =>
  err(HttpStatus.BAD_REQUEST, 'VALIDATION_ERROR', message);
