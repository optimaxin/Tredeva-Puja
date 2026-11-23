import { Global, Module, type DynamicModule } from '@nestjs/common';
import { loadEnv } from './env.js';
import type { Env } from './env.schema.js';

export const ENV = Symbol('ENV');

@Global()
@Module({})
export class ConfigModule {
  /** Pass `env` to skip reading process.env (used by tests). */
  static forRoot(env?: Env): DynamicModule {
    return {
      module: ConfigModule,
      providers: [{ provide: ENV, useFactory: () => env ?? loadEnv() }],
      exports: [ENV],
    };
  }
}
