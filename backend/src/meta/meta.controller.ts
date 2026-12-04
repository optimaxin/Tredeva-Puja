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

export class AppVersionPolicyDto {
  @ApiProperty({ type: String, nullable: true, example: '1.2.0', description: 'Builds older than this must update' })
  minVersion!: string | null;

  @ApiProperty({ type: String, nullable: true, description: 'Store listing to send the user to' })
  storeUrl!: string | null;
}

export class AppsPolicyDto {
  @ApiProperty({ type: AppVersionPolicyDto })
  android!: AppVersionPolicyDto;

  @ApiProperty({ type: AppVersionPolicyDto })
  ios!: AppVersionPolicyDto;
}

export class MetaResponseDto {
  @ApiProperty({ example: 'tredeva-puja-api' })
  name!: string;

  @ApiProperty({ example: '0.1.0' })
  version!: string;

  @ApiProperty({ enum: ['dev', 'staging', 'prod'], example: 'staging' })
  env!: 'dev' | 'staging' | 'prod';

  @ApiProperty({ type: AppsPolicyDto, description: 'Mobile app version gate (null = no minimum)' })
  apps!: AppsPolicyDto;
}

@ApiTags('meta')
@Public()
@Controller('meta')
export class MetaController {
  private readonly meta: MetaResponseDto;

  constructor(@Inject(ENV) env: Env) {
    this.meta = {
      name: APP_NAME,
      version: resolveVersion(env),
      env: env.APP_ENV,
      apps: {
        android: {
          minVersion: env.MIN_APP_VERSION_ANDROID ?? null,
          storeUrl: env.APP_STORE_URL_ANDROID ?? null,
        },
        ios: { minVersion: env.MIN_APP_VERSION_IOS ?? null, storeUrl: env.APP_STORE_URL_IOS ?? null },
      },
    };
  }

  @Get()
  @ApiOperation({ summary: 'API name, version, environment and the mobile app version gate' })
  @ApiOkResponse({ type: MetaResponseDto })
  @ApiDefaultResponse({ type: ErrorResponseDto, description: 'Error envelope' })
  getMeta(): MetaResponseDto {
    return this.meta;
  }
}
