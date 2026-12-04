import { HttpException, HttpStatus } from '@nestjs/common';

const err = (status: HttpStatus, code: string, message: string, details?: unknown) =>
  new HttpException({ code, message, ...(details !== undefined ? { details } : {}) }, status);

export const videoNotFound = () => err(HttpStatus.NOT_FOUND, 'VIDEO_NOT_FOUND', 'Video not found');
export const bookmarkNotFound = () =>
  err(HttpStatus.NOT_FOUND, 'BOOKMARK_NOT_FOUND', 'Bookmark not found');
export const videoNotReady = (status: string) =>
  err(HttpStatus.CONFLICT, 'VIDEO_NOT_READY', `The video is ${status}, not ready`);
export const premiumRequired = (plans: readonly unknown[]) =>
  err(HttpStatus.PAYMENT_REQUIRED, 'PREMIUM_REQUIRED', 'This video is for premium members', {
    plans,
  });
export const uploadTooLarge = (mb: number) =>
  err(HttpStatus.PAYLOAD_TOO_LARGE, 'UPLOAD_TOO_LARGE', `A source video can be at most ${mb} MB`);
export const uploadTypeUnsupported = () =>
  err(
    HttpStatus.UNSUPPORTED_MEDIA_TYPE,
    'UPLOAD_TYPE_UNSUPPORTED',
    'Upload an MP4, MOV or WebM video',
  );
export const publishRequirementsUnmet = (missing: string[]) =>
  err(HttpStatus.CONFLICT, 'PUBLISH_REQUIREMENTS_UNMET', 'This video cannot be published yet', {
    missing,
  });
export const markersInvalid = (problems: { path: string; message: string }[]) =>
  err(HttpStatus.UNPROCESSABLE_ENTITY, 'MARKERS_INVALID', 'The markers are not valid', {
    problems,
  });
export const bookmarkLimit = (max: number) =>
  err(HttpStatus.CONFLICT, 'BOOKMARK_LIMIT', `You can keep at most ${max} bookmarks`);
export const libraryNotConfigured = () =>
  err(
    HttpStatus.SERVICE_UNAVAILABLE,
    'LIBRARY_NOT_CONFIGURED',
    'The video library is not configured (LIBRARY_* and R2_* environment variables)',
  );
export const slugTaken = () =>
  err(HttpStatus.CONFLICT, 'SLUG_TAKEN', 'This slug is already used by another video');
export const badReference = (what: string) =>
  err(HttpStatus.BAD_REQUEST, 'BAD_REFERENCE', `Unknown ${what}`);
export const invalidTransition = (from: string, to: string) =>
  err(HttpStatus.CONFLICT, 'INVALID_TRANSITION', `A ${from} video cannot become ${to}`);
export const uploadNotFound = () =>
  err(
    HttpStatus.CONFLICT,
    'UPLOAD_NOT_FOUND',
    'No uploaded source was found in storage; upload the file first',
  );
export const storageUnavailable = () =>
  err(HttpStatus.BAD_GATEWAY, 'STORAGE_UNAVAILABLE', 'Video storage is temporarily unavailable');
export const unsupportedImageType = () =>
  err(
    HttpStatus.BAD_REQUEST,
    'UNSUPPORTED_FILE_TYPE',
    'Upload a JPEG, PNG or WebP image (the file content must match its type)',
  );
export const imageTooLarge = (mb: number) =>
  err(HttpStatus.PAYLOAD_TOO_LARGE, 'FILE_TOO_LARGE', `Images can be at most ${mb} MB`);
export const validation = (message: string) =>
  err(HttpStatus.BAD_REQUEST, 'VALIDATION_ERROR', message);
export const videoPublished = (what: string) =>
  err(HttpStatus.CONFLICT, 'VIDEO_PUBLISHED', `Unpublish the video before you ${what}`);
export const streamNotAvailable = () =>
  err(HttpStatus.NOT_FOUND, 'STREAM_NOT_AVAILABLE', 'This video is not served through a stream token');
export const streamNotConfigured = () =>
  err(
    HttpStatus.SERVICE_UNAVAILABLE,
    'STREAM_NOT_CONFIGURED',
    'Cloudflare Stream is not configured (LIBRARY_STREAM_ENABLED, CF_STREAM_*; linking also needs CF_STREAM_ACCOUNT_ID and CF_STREAM_API_TOKEN)',
  );
export const streamLockFailed = () =>
  err(
    HttpStatus.BAD_GATEWAY,
    'STREAM_LOCK_FAILED',
    'Cloudflare Stream refused to lock the video to signed URLs; it was not linked',
  );
export const streamUidTaken = () =>
  err(HttpStatus.CONFLICT, 'STREAM_UID_TAKEN', 'This Stream video is already linked to another video');
