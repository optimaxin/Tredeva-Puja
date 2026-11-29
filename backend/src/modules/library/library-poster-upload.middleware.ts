import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { raw } from 'express';
import { buildErrorBody } from '../../common/filters/error-response.js';
import { getRequestId } from '../../common/http/request-id.js';
import { IMAGE_MIME_TYPES, MAX_IMAGE_BYTES } from '../catalog/constants.js';

/** Mounted here (under the global /api/v1 prefix); the handler filters on method and path. */
export const LIBRARY_ADMIN_PATH = '/api/v1/admin/library';
const POSTER_PATH = /^\/videos\/[^/]+\/poster\/?$/;

/**
 * Parses the body of `POST /admin/library/videos/:id/poster` into a Buffer for JPEG/PNG/WebP only, capped at 2 MB. Like
 * the catalog image parser: requests without an Authorization header are not parsed at all (the guard answers 401).
 */
export function createPosterUploadParser(): RequestHandler {
  const parser = raw({ type: [...IMAGE_MIME_TYPES], limit: MAX_IMAGE_BYTES });
  return (req: Request, res: Response, next: NextFunction) => {
    if (req.method !== 'POST' || !POSTER_PATH.test(req.path) || !req.headers['authorization']) {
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
              `Images can be at most ${MAX_IMAGE_BYTES / (1024 * 1024)} MB`,
              getRequestId(req),
            ),
          );
        return;
      }
      next(err);
    });
  };
}
