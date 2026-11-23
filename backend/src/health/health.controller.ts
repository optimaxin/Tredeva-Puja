import { Controller, Get, HttpStatus, Res } from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import type { Response } from 'express';
import { HealthService, type ReadinessReport } from './health.service.js';
import { Public } from '../modules/auth/decorators.js';

/**
 * Probe endpoints. Mounted WITHOUT the /api/v1 prefix (see app.setup.ts) and exempt from
 * throttling. They intentionally return their own body (not the API error envelope)
 * so load balancers and humans can read per-dependency status on both 200 and 503.
 */
@ApiTags('health')
@Public()
@SkipThrottle()
@Controller('health')
export class HealthController {
  constructor(private readonly health: HealthService) {}

  @Get('live')
  @ApiOperation({ summary: 'Liveness: 200 while the process is up' })
  @ApiOkResponse({ schema: { example: { status: 'ok' } } })
  live(): { status: 'ok' } {
    return { status: 'ok' };
  }

  @Get('ready')
  @ApiOperation({ summary: 'Readiness: database and Redis reachable' })
  @ApiOkResponse({ description: 'All dependencies up' })
  @ApiServiceUnavailableResponse({
    description: 'At least one dependency is down or not configured',
  })
  async ready(@Res({ passthrough: true }) res: Response): Promise<ReadinessReport> {
    const report = await this.health.readiness();
    if (report.status !== 'ok') res.status(HttpStatus.SERVICE_UNAVAILABLE);
    return report;
  }
}
