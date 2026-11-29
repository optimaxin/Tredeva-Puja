import { HttpException, HttpStatus } from '@nestjs/common';

const err = (status: HttpStatus, code: string, message: string, details?: unknown) =>
  new HttpException({ code, message, ...(details !== undefined ? { details } : {}) }, status);

export const templePujaNotFound = () =>
  err(HttpStatus.NOT_FOUND, 'TEMPLE_PUJA_NOT_FOUND', 'Temple puja not found');
export const templeSlotNotFound = () =>
  err(HttpStatus.NOT_FOUND, 'TEMPLE_SLOT_NOT_FOUND', 'Slot not found');
export const templeBookingNotFound = () =>
  err(HttpStatus.NOT_FOUND, 'TEMPLE_BOOKING_NOT_FOUND', 'Booking not found');
export const slotFull = () =>
  err(HttpStatus.CONFLICT, 'SLOT_FULL', 'No seats are left in this slot');
export const slotClosed = () =>
  err(HttpStatus.CONFLICT, 'SLOT_CLOSED', 'This slot is not open for booking');
export const holdExpired = () =>
  err(
    HttpStatus.CONFLICT,
    'HOLD_EXPIRED',
    'The seat hold expired and the seat was released. Please book again.',
  );
export const tooManyHolds = () =>
  err(
    HttpStatus.CONFLICT,
    'TOO_MANY_HOLDS',
    'You already have several unpaid bookings. Pay or wait for them to expire.',
  );
export const viewingModeNotOffered = (offered: string[]) =>
  err(
    HttpStatus.UNPROCESSABLE_ENTITY,
    'VIEWING_MODE_NOT_OFFERED',
    'This puja is not offered in that viewing mode',
    { offered },
  );
export const templePujaExists = () =>
  err(
    HttpStatus.CONFLICT,
    'TEMPLE_PUJA_EXISTS',
    'This temple already offers that puja. Edit it instead.',
  );
export const templePujaInUse = () =>
  err(
    HttpStatus.CONFLICT,
    'TEMPLE_PUJA_IN_USE',
    'This puja has slots. Deactivate it instead of deleting it.',
  );
export const slotHasBookings = () =>
  err(
    HttpStatus.CONFLICT,
    'SLOT_HAS_BOOKINGS',
    'This slot has held or confirmed bookings. Refund or cancel them first.',
  );
export const slotCapacityBelowBooked = (booked: number) =>
  err(
    HttpStatus.CONFLICT,
    'SLOT_CAPACITY_BELOW_BOOKED',
    'The capacity cannot be lower than the seats already taken',
    { booked },
  );
export const bookingNotRefundable = (status: string) =>
  err(HttpStatus.CONFLICT, 'BOOKING_NOT_REFUNDABLE', `A ${status} booking cannot be refunded`, {
    status,
  });
export const bookingNotCancellable = (status: string) =>
  err(
    HttpStatus.CONFLICT,
    'BOOKING_NOT_CANCELLABLE',
    `A ${status} booking cannot be cancelled this way (refund a confirmed booking instead)`,
    { status },
  );
export const settlementTooLarge = () =>
  err(
    HttpStatus.UNPROCESSABLE_ENTITY,
    'SETTLEMENT_TOO_LARGE',
    'Too many transactions in this range. Choose a shorter period.',
  );
