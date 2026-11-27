import { Logger } from '@nestjs/common';

export const EMAIL_SENDER = Symbol('EMAIL_SENDER');

export interface EmailAttachment {
  filename: string;
  contentType: string;
  content: Buffer;
}

export interface EmailMessage {
  to: { address: string; name?: string };
  subject: string;
  text: string;
  html?: string;
  attachments?: EmailAttachment[];
}

/** Transactional email behind one interface (ZeptoMail today). `send` rejects when the provider refuses, so a job retries. */
export interface EmailSender {
  /** False for the logging stand-in: nothing leaves the process. */
  readonly configured: boolean;
  send(message: EmailMessage): Promise<void>;
}

/** Dev stand-in: logs that an email WOULD be sent (no address, no body: nothing personal is written to logs). */
export class LoggingEmailSender implements EmailSender {
  readonly configured = false;
  private readonly logger = new Logger('Email');

  send(message: EmailMessage): Promise<void> {
    this.logger.log(
      `email not sent (ZEPTOMAIL_TOKEN not configured): "${message.subject}", ${message.attachments?.length ?? 0} attachment(s)`,
    );
    return Promise.resolve();
  }
}

/** Records messages instead of sending them (tests). */
export class RecordingEmailSender implements EmailSender {
  readonly configured = true;
  readonly sent: EmailMessage[] = [];
  /** Reject the next `n` sends (to test retries). */
  failNext = 0;

  send(message: EmailMessage): Promise<void> {
    if (this.failNext > 0) {
      this.failNext--;
      return Promise.reject(new Error('email provider unavailable'));
    }
    this.sent.push(message);
    return Promise.resolve();
  }
}
