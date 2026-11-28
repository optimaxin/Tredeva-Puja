import { HttpException, HttpStatus } from '@nestjs/common';

const err = (status: HttpStatus, code: string, message: string) =>
  new HttpException({ code, message }, status);

export const chatClosed = () =>
  err(HttpStatus.CONFLICT, 'CHAT_CLOSED', 'This conversation is closed');
export const chatRateLimited = () =>
  err(HttpStatus.TOO_MANY_REQUESTS, 'CHAT_RATE_LIMITED', 'You are sending messages too fast');
export const chatNotFound = (asPandit: boolean) =>
  asPandit
    ? err(HttpStatus.NOT_FOUND, 'JOB_NOT_FOUND', 'Job not found')
    : err(HttpStatus.NOT_FOUND, 'BOOKING_NOT_FOUND', 'Booking not found');
