import { HttpException, HttpStatus } from '@nestjs/common';

const err = (status: HttpStatus, code: string, message: string) => new HttpException({ code, message }, status);

export const penaltyNotFound = () => err(HttpStatus.NOT_FOUND, 'PENALTY_NOT_FOUND', 'Penalty not found');
export const shopNotFound = () => err(HttpStatus.NOT_FOUND, 'MYSTERY_SHOP_NOT_FOUND', 'Mystery shop not found');
export const panditNotFound = () => err(HttpStatus.NOT_FOUND, 'PANDIT_NOT_FOUND', 'Pandit not found');
export const selfApproval = () =>
  err(HttpStatus.FORBIDDEN, 'SELF_APPROVAL', 'A penalty must be decided by a different admin than the proposer');
export const flagNotReviewed = () =>
  err(HttpStatus.CONFLICT, 'FLAG_NOT_REVIEWED', 'Review the flag (status reviewed) before proposing a penalty');
export const flagNotAboutPandit = () =>
  err(HttpStatus.CONFLICT, 'FLAG_NOT_ABOUT_PANDIT', 'This flag is not about a pandit');
export const penaltyExists = () =>
  err(HttpStatus.CONFLICT, 'PENALTY_EXISTS', 'This flag already has a penalty proposed or approved');
export const penaltyNotProposed = () =>
  err(HttpStatus.CONFLICT, 'PENALTY_NOT_PROPOSED', 'This penalty was already decided');
export const shopNotAssigned = () =>
  err(HttpStatus.CONFLICT, 'MYSTERY_SHOP_NOT_ASSIGNED', 'This mystery shop is no longer assigned');
export const notYourShop = () =>
  err(HttpStatus.FORBIDDEN, 'NOT_YOUR_SHOP', 'Only the assigned shopper can record this outcome');
export const bookingMissing = () => err(HttpStatus.NOT_FOUND, 'BOOKING_NOT_FOUND', 'Booking not found');
export const shopperMissing = () => err(HttpStatus.NOT_FOUND, 'SHOPPER_NOT_FOUND', 'Shopper user not found');
export const flagNotFound = () => err(HttpStatus.NOT_FOUND, 'FLAG_NOT_FOUND', 'Trust flag not found');
