import { HttpException, HttpStatus } from '@nestjs/common';

const err = (status: HttpStatus, code: string, message: string, details?: unknown) =>
  new HttpException({ code, message, ...(details !== undefined ? { details } : {}) }, status);

/** The plan code is unknown, inactive, or not synced to Razorpay yet. */
export const planNotAvailable = () =>
  err(HttpStatus.CONFLICT, 'PLAN_NOT_AVAILABLE', 'This plan is not available right now');
/** The user already has a non-terminal subscription (one at a time). */
export const subscriptionExists = () =>
  err(HttpStatus.CONFLICT, 'SUBSCRIPTION_EXISTS', 'You already have a subscription');
/** Also the owner-only 404: somebody else's subscription looks exactly like a missing one. */
export const subscriptionNotFound = () =>
  err(HttpStatus.NOT_FOUND, 'SUBSCRIPTION_NOT_FOUND', 'Subscription not found');
export const subscriptionsNotConfigured = () =>
  err(
    HttpStatus.SERVICE_UNAVAILABLE,
    'SUBSCRIPTIONS_NOT_CONFIGURED',
    'Subscriptions are not configured',
  );
export const subscriptionProviderUnavailable = () =>
  err(
    HttpStatus.SERVICE_UNAVAILABLE,
    'SUBSCRIPTION_PROVIDER_UNAVAILABLE',
    'The payment gateway is not reachable right now. Please try again shortly.',
  );
/** Provider text is sanitised: a short code and a trimmed description, never raw bodies or credentials. */
export const subscriptionProviderError = (code: string, message: string) =>
  err(
    HttpStatus.BAD_GATEWAY,
    'SUBSCRIPTION_PROVIDER_ERROR',
    'The payment gateway rejected the subscription request',
    { providerCode: code.slice(0, 80), providerMessage: message.slice(0, 200) },
  );
export const subscriptionSignatureInvalid = () =>
  err(
    HttpStatus.BAD_REQUEST,
    'PAYMENT_SIGNATURE_INVALID',
    'Subscription payment signature is not valid',
  );
export const subscriptionNotCancellable = (status: string) =>
  err(
    HttpStatus.CONFLICT,
    'SUBSCRIPTION_NOT_CANCELLABLE',
    `A ${status} subscription cannot be cancelled`,
    { status },
  );
export const planAlreadySynced = () =>
  err(HttpStatus.CONFLICT, 'PLAN_ALREADY_SYNCED', 'This plan already exists at the gateway');
export const grantNotFound = () =>
  err(HttpStatus.NOT_FOUND, 'PREMIUM_GRANT_NOT_FOUND', 'Premium grant not found');
export const userNotFound = () => err(HttpStatus.NOT_FOUND, 'USER_NOT_FOUND', 'User not found');
export const grantUntilInvalid = () =>
  err(HttpStatus.BAD_REQUEST, 'VALIDATION_ERROR', 'until must be in the future (at most 5 years)');
