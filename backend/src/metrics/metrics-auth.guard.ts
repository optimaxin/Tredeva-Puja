import {
  type CanActivate,
  type ExecutionContext,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { createHash, timingSafeEqual } from 'node:crypto';
import type { Request } from 'express';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.schema.js';

const digest = (value: string) => createHash('sha256').update(value).digest();

/**
 * Requires `Authorization: Bearer <METRICS_TOKEN>` whenever a token is configured.
 * METRICS_TOKEN is mandatory in staging/prod (env validation); in dev without a token
 * the endpoint is open.
 */
@Injectable()
export class MetricsAuthGuard implements CanActivate {
  constructor(@Inject(ENV) private readonly env: Env) {}

  canActivate(context: ExecutionContext): boolean {
    const token = this.env.METRICS_TOKEN;
    if (!token) {
      if (this.env.APP_ENV !== 'dev') throw new UnauthorizedException();
      return true;
    }
    const req = context.switchToHttp().getRequest<Request>();
    const header = req.headers.authorization ?? '';
    const match = /^Bearer (.+)$/.exec(header);
    if (!match?.[1] || !timingSafeEqual(digest(match[1]), digest(token))) {
      throw new UnauthorizedException();
    }
    return true;
  }
}
