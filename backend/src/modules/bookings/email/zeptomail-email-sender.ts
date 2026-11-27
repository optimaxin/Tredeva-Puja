import type { EmailMessage, EmailSender } from './email-sender.js';

export interface ZeptoMailOptions {
  token: string;
  fromAddress: string;
  fromName: string;
  /** Region endpoint: `https://api.zeptomail.in/v1.1/email` (India), `.com` or `.eu`. */
  apiUrl: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

/** ZeptoMail over its HTTP API. The token is sent as `Authorization: Zoho-enczapikey <token>` and never logged. */
export class ZeptoMailEmailSender implements EmailSender {
  readonly configured = true;
  private readonly authorization: string;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly opts: ZeptoMailOptions) {
    // The console shows the key with or without the scheme; accept both.
    this.authorization = /^Zoho-enczapikey\s/i.test(opts.token)
      ? opts.token
      : `Zoho-enczapikey ${opts.token}`;
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  async send(message: EmailMessage): Promise<void> {
    const body = {
      from: { address: this.opts.fromAddress, name: this.opts.fromName },
      to: [{ email_address: { address: message.to.address, name: message.to.name } }],
      subject: message.subject,
      textbody: message.text,
      ...(message.html ? { htmlbody: message.html } : {}),
      ...(message.attachments?.length
        ? {
            attachments: message.attachments.map((a) => ({
              name: a.filename,
              mime_type: a.contentType,
              content: a.content.toString('base64'),
            })),
          }
        : {}),
    };
    let res: Response;
    try {
      res = await this.fetchImpl(this.opts.apiUrl, {
        method: 'POST',
        headers: {
          Authorization: this.authorization,
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.opts.timeoutMs ?? 15_000),
      });
    } catch {
      throw new Error('ZeptoMail is not reachable');
    }
    // Status only: the response (and our request) can contain the recipient's address.
    if (!res.ok) throw new Error(`ZeptoMail answered ${res.status}`);
  }
}
