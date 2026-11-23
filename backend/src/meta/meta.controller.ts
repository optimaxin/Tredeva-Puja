import { Controller, Get, Inject } from '@nestjs/common';
import {
  ApiDefaultResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiTags,
} from '@nestjs/swagger';
import { APP_NAME, resolveVersion } from '../common/app-info.js';
import { ErrorResponseDto } from '../common/filters/error-response.js';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.schema.js';
import { Public } from '../modules/auth/decorators.js';

export class MetaResponseDto {
  @ApiProperty({ example: 'tredeva-puja-api' })
  name!: string;

  @ApiProperty({ example: '0.1.0' })
  version!: string;

  @ApiProperty({ enum: ['dev', 'staging', 'prod'], example: 'staging' })
  env!: 'dev' | 'staging' | 'prod';
}

@ApiTags('meta')
@Public()
@Controller('meta')
export class MetaController {
  private readonly meta: MetaResponseDto;

  constructor(@Inject(ENV) env: Env) {
    this.meta = { name: APP_NAME, version: resolveVersion(env), env: env.APP_ENV };
  }

  @Get()
  @ApiOperation({ summary: 'API name, version and environment' })
  @ApiOkResponse({ type: MetaResponseDto })
  @ApiDefaultResponse({ type: ErrorResponseDto, description: 'Error envelope' })
  getMeta(): MetaResponseDto {
    return this.meta;
  }
}
