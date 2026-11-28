import { HttpException, HttpStatus } from '@nestjs/common';

const err = (status: HttpStatus, code: string, message: string) =>
  new HttpException({ code, message }, status);

export const notificationNotFound = () =>
  err(HttpStatus.NOT_FOUND, 'NOTIFICATION_NOT_FOUND', 'Notification not found');
