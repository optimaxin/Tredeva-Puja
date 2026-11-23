import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

/** The ONE error shape returned by every failing endpoint. */
export interface ErrorBody {
  error: {
    code: string;
    message: string;
    requestId: string;
    details?: unknown;
  };
}

export function buildErrorBody(
  code: string,
  message: string,
  requestId: string,
  details?: unknown,
): ErrorBody {
  return { error: { code, message, requestId, ...(details !== undefined ? { details } : {}) } };
}

export class ErrorDetailDto {
  @ApiProperty({ example: 'NOT_FOUND', description: 'Stable machine-readable error code' })
  code!: string;

  @ApiProperty({ example: 'Cannot GET /nope' })
  message!: string;

  @ApiProperty({ example: '0b7f3d1e-6a53-4c43-9d57-6f1d5c8a2b11' })
  requestId!: string;

  @ApiPropertyOptional({ description: 'Extra context such as per-field validation errors' })
  details?: unknown;
}

export class ErrorResponseDto {
  @ApiProperty({ type: ErrorDetailDto })
  error!: ErrorDetailDto;
}
