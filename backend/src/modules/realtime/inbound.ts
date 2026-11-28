import { Injectable } from '@nestjs/common';
import type { z } from 'zod';
import type { AuthUser } from '../auth/auth.types.js';
import type { RateRule } from './rate-limiter.js';

/** What an inbound handler may do with the calling socket. */
export interface InboundSocket {
  readonly id: string;
  join(room: string): void | Promise<void>;
  leave(room: string): void | Promise<void>;
}

export interface InboundContext {
  user: AuthUser;
  socket: InboundSocket;
}

export interface AckError {
  error: { code: string; message: string; details?: unknown };
}
export type AckOk = { ok: true } & Record<string, unknown>;
export type Ack = AckOk | AckError;

/** One client -> server event: schema-validated, rate limited per user, then handled. Unknown events have no spec and are dropped. */
export interface InboundSpec<S extends z.ZodType = z.ZodType> {
  event: string;
  schema: S;
  /** Per-user limit; hits over it answer `RATE_LIMITED` (the handler is not run). */
  limit: RateRule;
  handle(ctx: InboundContext, payload: z.output<S>): Promise<Ack> | Ack;
}

@Injectable()
export class InboundRegistry {
  private readonly specs = new Map<string, InboundSpec>();

  register<S extends z.ZodType>(spec: InboundSpec<S>): void {
    if (this.specs.has(spec.event)) throw new Error(`inbound event ${spec.event} registered twice`);
    this.specs.set(spec.event, spec);
  }

  list(): InboundSpec[] {
    return [...this.specs.values()];
  }

  get(event: string): InboundSpec | undefined {
    return this.specs.get(event);
  }
}

export const ackError = (code: string, message: string, details?: unknown): AckError => ({
  error: { code, message, ...(details !== undefined ? { details } : {}) },
});
