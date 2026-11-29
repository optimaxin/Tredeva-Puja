import { HttpException, HttpStatus } from '@nestjs/common';

const err = (status: HttpStatus, code: string, message: string, details?: unknown) =>
  new HttpException({ code, message, ...(details !== undefined ? { details } : {}) }, status);

export const liveNotOpen = (opensAt: Date, closesAt: Date) =>
  err(
    HttpStatus.CONFLICT,
    'LIVE_NOT_OPEN',
    'The live session is not open for this booking right now',
    {
      opensAt: opensAt.toISOString(),
      closesAt: closesAt.toISOString(),
    },
  );
export const liveNotOnlineBooking = () =>
  err(
    HttpStatus.CONFLICT,
    'LIVE_NOT_ONLINE_BOOKING',
    'Live video is only available for online bookings',
  );
export const liveAlreadyStarted = () =>
  err(
    HttpStatus.CONFLICT,
    'LIVE_ALREADY_STARTED',
    'The session has already started, so recording consent can no longer change',
  );
export const liveNotConfigured = () =>
  err(HttpStatus.SERVICE_UNAVAILABLE, 'LIVE_NOT_CONFIGURED', 'Live video is not configured');
/** Not in the Phase 8 contract: recording consent is refused while the platform has recording switched off. */
export const liveRecordingDisabled = () =>
  err(HttpStatus.CONFLICT, 'LIVE_RECORDING_DISABLED', 'Recording is not available right now');
export const recordingNotAvailable = () =>
  err(HttpStatus.NOT_FOUND, 'RECORDING_NOT_AVAILABLE', 'There is no recording to show');
export const liveSessionNotFound = () =>
  err(HttpStatus.NOT_FOUND, 'LIVE_SESSION_NOT_FOUND', 'Live session not found');
/** Not in the Phase 8 contract: the private recordings bucket could not be reached. */
export const recordingStorageUnavailable = () =>
  err(
    HttpStatus.SERVICE_UNAVAILABLE,
    'RECORDING_STORAGE_UNAVAILABLE',
    'The recording storage is unavailable, try again shortly',
  );
export const rateLimited = () =>
  err(HttpStatus.TOO_MANY_REQUESTS, 'RATE_LIMITED', 'Too many attempts, try again later');
export const bookingNotFound = () =>
  err(HttpStatus.NOT_FOUND, 'BOOKING_NOT_FOUND', 'Booking not found');
export const jobNotFound = () => err(HttpStatus.NOT_FOUND, 'JOB_NOT_FOUND', 'Job not found');
