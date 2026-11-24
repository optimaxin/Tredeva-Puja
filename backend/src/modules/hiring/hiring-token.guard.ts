import {
  createParamDecorator,
  type CanActivate,
  type ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import type { Request } from 'express';
import { HIRING_TOKEN_HEADER } from './constants.js';
import { HiringApplicantService } from './hiring-applicant.service.js';
import type { HiringRecord } from './repositories/records.js';

export interface HiringRequest extends Request {
  hiringApplication?: HiringRecord;
}

/** The applicant's token from `Authorization: Bearer <token>` or `X-Hiring-Token`. Never from the URL. */
export function readHiringToken(req: Request): string | undefined {
  const bearer = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization ?? '');
  if (bearer?.[1]) return bearer[1];
  const header = req.headers[HIRING_TOKEN_HEADER];
  return typeof header === 'string' && header.length > 0 ? header : undefined;
}

/**
 * Authenticates the public applicant by their access token and attaches the application. Missing,
 * malformed and unknown tokens all answer the same 401, so tokens cannot be probed.
 */
@Injectable()
export class HiringTokenGuard implements CanActivate {
  constructor(private readonly applicants: HiringApplicantService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return false;
    const req = context.switchToHttp().getRequest<HiringRequest>();
    const record = await this.applicants.authenticate(readHiringToken(req));
    if (!record) {
      throw new HttpException(
        { code: 'UNAUTHENTICATED', message: 'Missing or invalid application access token' },
        HttpStatus.UNAUTHORIZED,
      );
    }
    req.hiringApplication = record;
    return true;
  }
}

/** The application the access token belongs to (use with HiringTokenGuard). */
export const CurrentHiringApplication = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): HiringRecord =>
    ctx.switchToHttp().getRequest<HiringRequest>().hiringApplication as HiringRecord,
);
