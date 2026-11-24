import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { raw } from 'express';
import { buildErrorBody } from '../../common/filters/error-response.js';
import { getRequestId } from '../../common/http/request-id.js';
import { ALLOWED_MIME_TYPES } from './files.js';
import { MAX_DOCUMENT_BYTES } from './constants.js';

/** Where the raw parsers are mounted (under the global /api/v1 prefix). */
export const DOCUMENT_UPLOAD_PATH = '/api/v1/pandit/application/documents';
/** The public hiring form uploads with an access token instead of a Firebase session. */
export const HIRING_UPLOAD_PATH = '/api/v1/hiring/applications/me/documents';

/**
 * Parses the request body of `PUT .../documents/:kind` into a Buffer for the allowed file types
 * only, capped at 5 MB. Anything else is left for the normal JSON parser, so the handler sees a
 * non-Buffer body and answers 400 UNSUPPORTED_FILE_TYPE. Requests without a credential header (one of
 * `credentialHeaders`)
 * are not parsed at all (the guard answers 401), so an anonymous caller cannot make us buffer
 * megabytes. Oversized bodies answer 413 FILE_TOO_LARGE in the standard error envelope.
 */
export function createDocumentUploadParser(
  credentialHeaders: string[] = ['authorization'],
): RequestHandler {
  const parser = raw({ type: [...ALLOWED_MIME_TYPES], limit: MAX_DOCUMENT_BYTES });
  return (req: Request, res: Response, next: NextFunction) => {
    if (req.method !== 'PUT' || !credentialHeaders.some((h) => Boolean(req.headers[h]))) {
      next();
      return;
    }
    parser(req, res, (err?: unknown) => {
      if (!err) {
        next();
        return;
      }
      const e = err as { type?: string; status?: number };
      if (e.type === 'entity.too.large' || e.status === 413) {
        res
          .status(413)
          .json(
            buildErrorBody(
              'FILE_TOO_LARGE',
              `Files can be at most ${MAX_DOCUMENT_BYTES / (1024 * 1024)} MB`,
              getRequestId(req),
            ),
          );
        return;
      }
      next(err);
    });
  };
}
