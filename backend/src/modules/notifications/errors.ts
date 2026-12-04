import { HttpException, HttpStatus } from '@nestjs/common';

const err = (status: HttpStatus, code: string, message: string) =>
  new HttpException({ code, message }, status);

export const notificationNotFound = () =>
  err(HttpStatus.NOT_FOUND, 'NOTIFICATION_NOT_FOUND', 'Notification not found');

export const whatsappWebhookSignatureInvalid = () =>
  err(HttpStatus.UNAUTHORIZED, 'WHATSAPP_WEBHOOK_SIGNATURE_INVALID', 'Webhook signature is invalid');
export const whatsappWebhookPayloadInvalid = () =>
  err(HttpStatus.BAD_REQUEST, 'WHATSAPP_WEBHOOK_PAYLOAD_INVALID', 'Webhook payload is invalid');
export const whatsappVerifyRejected = () =>
  err(HttpStatus.FORBIDDEN, 'WHATSAPP_WEBHOOK_VERIFY_REJECTED', 'Webhook verification failed');
export const whatsappUnavailable = () =>
  err(HttpStatus.CONFLICT, 'WHATSAPP_UNAVAILABLE', 'WhatsApp messages are not available right now');
export const whatsappNeedsVerifiedPhone = () =>
  err(
    HttpStatus.CONFLICT,
    'WHATSAPP_NEEDS_VERIFIED_PHONE',
    'Verify your phone number with an OTP before turning on WhatsApp messages',
  );
