import { HttpException, HttpStatus } from '@nestjs/common';

const err = (status: HttpStatus, code: string, message: string, details?: unknown) =>
  new HttpException({ code, message, ...(details !== undefined ? { details } : {}) }, status);

export const pujaNotFound = () => err(HttpStatus.NOT_FOUND, 'PUJA_NOT_FOUND', 'Puja not found');
export const categoryNotFound = () =>
  err(HttpStatus.NOT_FOUND, 'CATEGORY_NOT_FOUND', 'Category not found');
export const deityNotFound = () => err(HttpStatus.NOT_FOUND, 'DEITY_NOT_FOUND', 'Deity not found');
export const festivalNotFound = () =>
  err(HttpStatus.NOT_FOUND, 'FESTIVAL_NOT_FOUND', 'Festival not found');
export const slugTaken = () =>
  err(HttpStatus.CONFLICT, 'SLUG_TAKEN', 'This slug is already used (or was used by another puja)');
export const inUse = (what: string) =>
  err(HttpStatus.CONFLICT, 'IN_USE', `This ${what} is still used by pujas; move them first`);
export const badReference = (what: string) =>
  err(HttpStatus.BAD_REQUEST, 'BAD_REFERENCE', `Unknown ${what}`);
export const publishRequirementsUnmet = (missing: string[]) =>
  err(HttpStatus.CONFLICT, 'PUBLISH_REQUIREMENTS_UNMET', 'This puja cannot be published yet', {
    missing,
  });
export const invalidTransition = (from: string, to: string) =>
  err(HttpStatus.CONFLICT, 'INVALID_TRANSITION', `A ${from} puja cannot become ${to}`);
export const unsupportedImageType = () =>
  err(
    HttpStatus.BAD_REQUEST,
    'UNSUPPORTED_FILE_TYPE',
    'Upload a JPEG, PNG or WebP image (the file content must match its type)',
  );
export const imageTooLarge = (mb: number) =>
  err(HttpStatus.PAYLOAD_TOO_LARGE, 'FILE_TOO_LARGE', `Images can be at most ${mb} MB`);
