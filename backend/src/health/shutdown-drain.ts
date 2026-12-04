import { Inject, Injectable, Logger, type BeforeApplicationShutdown } from '@nestjs/common';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.schema.js';

/**
 * Connection draining for a rolling restart behind a load balancer. On SIGTERM Nest runs `beforeApplicationShutdown`
 * hooks BEFORE it closes the HTTP listener: we flip `draining` (so /health/ready answers 503 and the balancer stops
 * choosing this instance) and then keep serving for SHUTDOWN_DRAIN_MS so requests already routed here finish and the
 * balancer's next probe sees the 503. /health/live stays 200 (the process is fine, it is only leaving).
 * SHUTDOWN_DRAIN_MS=0 (the single-VM default) flips the flag and closes at once, as before.
 */
@Injectable()
export class ShutdownDrain implements BeforeApplicationShutdown {
  private readonly logger = new Logger('ShutdownDrain');
  private flag = false;

  constructor(@Inject(ENV) private readonly env: Env) {}

  get draining(): boolean {
    return this.flag;
  }

  async beforeApplicationShutdown(signal?: string): Promise<void> {
    this.flag = true;
    const ms = this.env.SHUTDOWN_DRAIN_MS;
    if (ms <= 0) return;
    this.logger.log(`${signal ?? 'shutdown'}: draining for ${ms} ms (readiness now 503)`);
    await new Promise<void>((resolve) => setTimeout(resolve, ms));
  }
}
