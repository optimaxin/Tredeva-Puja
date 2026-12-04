export const WHATSAPP_SENDER = Symbol('WHATSAPP_SENDER');

/** One approved-template send. `to` is digits only (E.164 without the plus). Parameters are body-text placeholders in order. */
export interface WhatsappTemplateMessage {
  to: string;
  template: string;
  /** BCP-47-ish code the template was approved in (`en`, `hi`, `en_US` ...). */
  language: string;
  params: string[];
}

export interface WhatsappSendResult {
  /** The Cloud API message id (`wamid....`): later webhook statuses refer to it. */
  messageId: string;
}

/** A failed send. `retryable` = a later attempt can succeed (rate limit, outage); otherwise the channel falls back. */
export class WhatsappSendError extends Error {
  constructor(
    readonly code: string,
    readonly retryable: boolean,
  ) {
    super(`whatsapp_${code}`);
    this.name = 'WhatsappSendError';
  }
}

/** The WhatsApp Business Cloud API behind one interface. Messages are templates only (we never open a 24h free-form session). */
export interface WhatsappSender {
  /** False when disabled or credentials are missing: nothing is sent, the delivery is skipped (never an error). */
  readonly configured: boolean;
  /** Throws `WhatsappSendError`. Never put the phone number in an error message. */
  sendTemplate(message: WhatsappTemplateMessage): Promise<WhatsappSendResult>;
}

/** Used when WHATSAPP_ENABLED is off: every send is skipped. */
export class DisabledWhatsappSender implements WhatsappSender {
  readonly configured = false;
  sendTemplate(): Promise<WhatsappSendResult> {
    return Promise.reject(new WhatsappSendError('disabled', false));
  }
}

/** Test double: records sends, can be scripted to fail. */
export class RecordingWhatsappSender implements WhatsappSender {
  configured = true;
  readonly sent: WhatsappTemplateMessage[] = [];
  /** Errors thrown (once each, in order) by the next sends. */
  failures: WhatsappSendError[] = [];
  private n = 0;

  sendTemplate(message: WhatsappTemplateMessage): Promise<WhatsappSendResult> {
    const failure = this.failures.shift();
    if (failure) return Promise.reject(failure);
    this.sent.push(structuredClone(message));
    return Promise.resolve({ messageId: `wamid.TEST${++this.n}` });
  }
}
