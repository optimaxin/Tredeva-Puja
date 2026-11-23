import { applyDecorators, SetMetadata } from '@nestjs/common';
import { ApiHeader } from '@nestjs/swagger';

export const IDEMPOTENT_METADATA = 'tredeva:idempotent';

export interface IdempotentOptions {
  /** Reject requests without an Idempotency-Key header (use for payments). Default: false. */
  required?: boolean;
}

/**
 * Opt a route (or controller) into Idempotency-Key handling. Replays within 24 h return the
 * stored status and body; the same key with a different payload or while in flight is a 409.
 */
export function Idempotent(options: IdempotentOptions = {}): MethodDecorator & ClassDecorator {
  return applyDecorators(
    SetMetadata(IDEMPOTENT_METADATA, { required: options.required ?? false }),
    ApiHeader({
      name: 'Idempotency-Key',
      required: options.required ?? false,
      description: 'Unique key (1-255 chars: A-Z a-z 0-9 _ - . :) making retries safe for 24 h.',
    }),
  );
}
