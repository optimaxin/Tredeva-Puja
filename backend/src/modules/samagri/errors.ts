import { HttpException, HttpStatus } from '@nestjs/common';

const err = (status: HttpStatus, code: string, message: string, details?: unknown) =>
  new HttpException({ code, message, ...(details !== undefined ? { details } : {}) }, status);

export const kitSigningNotConfigured = () =>
  err(
    HttpStatus.SERVICE_UNAVAILABLE,
    'KIT_SIGNING_NOT_CONFIGURED',
    'Kit signing keys are not configured',
  );
export const kitNotFound = () => err(HttpStatus.NOT_FOUND, 'KIT_NOT_FOUND', 'Kit not found');
export const kitSkuTaken = () =>
  err(HttpStatus.CONFLICT, 'KIT_SKU_TAKEN', 'Another kit already uses this SKU');
export const kitNotActive = () =>
  err(HttpStatus.CONFLICT, 'KIT_NOT_ACTIVE', 'Only an active kit can be issued');
export const pickupPointNotFound = () =>
  err(HttpStatus.NOT_FOUND, 'PICKUP_POINT_NOT_FOUND', 'Pickup point not found');
export const pickupPointInactive = () =>
  err(HttpStatus.CONFLICT, 'PICKUP_POINT_INACTIVE', 'This pickup point is not active');
export const pujaTypeNotFound = () =>
  err(HttpStatus.NOT_FOUND, 'PUJA_TYPE_NOT_FOUND', 'Puja type not found');
export const insufficientStock = (available: number) =>
  err(HttpStatus.CONFLICT, 'INSUFFICIENT_STOCK', 'Not enough kits in stock', { available });
export const unitNotFound = () =>
  err(HttpStatus.NOT_FOUND, 'KIT_UNIT_NOT_FOUND', 'Kit unit not found');
export const unitNotVoidable = () =>
  err(HttpStatus.CONFLICT, 'KIT_UNIT_NOT_VOIDABLE', 'This unit is already void or used');
/** A scan that is not a genuine, live unit: unparsable, unknown, forged, wrong kit or void all look the same. */
export const kitInvalid = () =>
  err(HttpStatus.UNPROCESSABLE_ENTITY, 'KIT_INVALID', 'This QR code is not a valid kit');
export const kitAlreadyTaken = () =>
  err(HttpStatus.CONFLICT, 'KIT_ALREADY_TAKEN', 'This kit has already been collected');
export const kitMismatch = () =>
  err(HttpStatus.CONFLICT, 'KIT_MISMATCH', 'This kit is not the kit for this booking');
export const bookingHasKit = () =>
  err(HttpStatus.CONFLICT, 'BOOKING_HAS_KIT', 'A kit was already collected for this booking');
export const bookingNotScannable = () =>
  err(
    HttpStatus.CONFLICT,
    'BOOKING_NOT_SCANNABLE',
    'A kit can only be collected while the booking is assigned or you are on the way',
  );
export const bookingNotFound = () =>
  err(HttpStatus.NOT_FOUND, 'BOOKING_NOT_FOUND', 'Booking not found');
export const panditRequired = () =>
  err(HttpStatus.FORBIDDEN, 'PANDIT_NOT_APPROVED', 'No approved pandit profile for this account');
