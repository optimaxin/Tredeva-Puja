import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { raw } from 'express';
import { buildErrorBody } from '../../common/filters/error-response.js';
import { getRequestId } from '../../common/http/request-id.js';
import { ALLOWED_MIME_TYPES } from '../pandits/files.js';
import { MAX_DOCUMENT_BYTES } from './constants.js';

/** `POST /admin/temples/:id/documents`, relative to the mount path `/api/v1/admin/temples`. */
const DOCUMENT_PATH = /^\/[0-9a-fA-F-]{36}\/documents\/?$/;

/**
 * Keeps the body of the trust-document upload as a Buffer for PDF/JPEG/PNG/WebP only, capped at 5 MB (the file IS the request
 * body; the kind goes in the query string). Requests without an Authorization header are not parsed at all (the guard
 * answers 401), so an anonymous caller cannot make us buffer megabytes. Oversized bodies answer 413 FILE_TOO_LARGE.
 */
export function createTempleDocumentParser(): RequestHandler {
  const parser = raw({ type: [...ALLOWED_MIME_TYPES], limit: MAX_DOCUMENT_BYTES });
  return (req: Request, res: Response, next: NextFunction) => {
    if (req.method !== 'POST' || !DOCUMENT_PATH.test(req.path) || !req.headers['authorization']) {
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
