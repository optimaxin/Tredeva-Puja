import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { raw } from 'express';
import { buildErrorBody } from '../../../common/filters/error-response.js';
import { getRequestId } from '../../../common/http/request-id.js';

/** Where the raw-body parser is mounted (under the global /api/v1 prefix). */
export const RAZORPAY_WEBHOOK_PATH = '/api/v1/webhooks/razorpay';

/** A Razorpay event is a few KB; anything near this is not one. */
export const WEBHOOK_MAX_BYTES = 256 * 1024;

/**
 * Keeps the body of `POST /webhooks/razorpay` as a Buffer, byte for byte, because the HMAC is computed over the exact
 * bytes Razorpay sent (re-serialising parsed JSON would not match). Mounted for that single path only, before Nest's
 * JSON parser; every other route keeps JSON parsing. POST only, any content type.
 */
export function createWebhookParser(): RequestHandler {
  const parser = raw({ type: () => true, limit: WEBHOOK_MAX_BYTES });
  return (req: Request, res: Response, next: NextFunction) => {
    if (req.method !== 'POST') {
      next();
      return;
    }
    parser(req, res, (err?: unknown) => {
      if (!err) {
        next();
        return;
      }
      const e = err as { type?: string; status?: number };
      const tooLarge = e.type === 'entity.too.large' || e.status === 413;
      res
        .status(tooLarge ? 413 : 400)
        .json(
          buildErrorBody(
            tooLarge ? 'WEBHOOK_TOO_LARGE' : 'WEBHOOK_PAYLOAD_INVALID',
            tooLarge ? 'Webhook body is too large' : 'Webhook body could not be read',
            getRequestId(req),
          ),
        );
    });
  };
}
