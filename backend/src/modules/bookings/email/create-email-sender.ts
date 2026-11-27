import type { Env } from '../../../config/env.schema.js';
import { LoggingEmailSender, type EmailSender } from './email-sender.js';
import { ZeptoMailEmailSender } from './zeptomail-email-sender.js';

/** ZeptoMail when its token and sender are configured, else the logging stand-in (dev only: staging/prod require them). */
export function createEmailSender(env: Env): EmailSender {
  if (env.ZEPTOMAIL_TOKEN && env.ZEPTOMAIL_FROM_ADDRESS) {
    return new ZeptoMailEmailSender({
      token: env.ZEPTOMAIL_TOKEN,
      fromAddress: env.ZEPTOMAIL_FROM_ADDRESS,
      fromName: env.ZEPTOMAIL_FROM_NAME,
      apiUrl: env.ZEPTOMAIL_API_URL,
    });
  }
  return new LoggingEmailSender();
}
