import { Inject, Injectable, Logger } from '@nestjs/common';
import { REALTIME_KV, type RealtimeKv } from './kv/realtime-kv.js';

export interface RateRule {
  max: number;
  windowMs: number;
}

/**
 * Fixed-window limiter on the realtime KV. FAILS OPEN when the store is down: a Redis outage must not take chat and
 * live tracking offline (the HTTP throttler and the per-socket flood guard still apply).
 */
@Injectable()
export class RateLimiter {
  private readonly logger = new Logger('RateLimiter');
  private lastWarn = 0;

  constructor(@Inject(REALTIME_KV) private readonly kv: RealtimeKv) {}

  /** True when the hit is within the rule. */
  async allow(key: string, rule: RateRule): Promise<boolean> {
    try {
      return (await this.kv.incrWindow(`rl:${key}`, rule.windowMs)) <= rule.max;
    } catch (err) {
      if (Date.now() - this.lastWarn > 30_000) {
        this.lastWarn = Date.now();
        this.logger.warn(`rate limiter unavailable (allowing): ${(err as Error).message}`);
      }
      return true;
    }
  }
}
