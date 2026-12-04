import {
  Global,
  Inject,
  Injectable,
  Logger,
  Module,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import postgres, { type Sql } from 'postgres';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.schema.js';
import * as schema from './schema/index.js';

export type Database = PostgresJsDatabase<typeof schema>;

@Injectable()
export class DbService implements OnApplicationShutdown {
  private readonly logger = new Logger(DbService.name);
  /** Raw postgres.js client; null when DATABASE_URL is not configured (APP_ENV=dev only). */
  readonly sql: Sql | null;
  /** Drizzle client; null when DATABASE_URL is not configured (APP_ENV=dev only). */
  readonly db: Database | null;
  /** Postgres.js client for READ_REPLICA_URL; null when no replica is configured. */
  private readonly readSql: Sql | null = null;
  private readonly readDb: Database | null = null;

  constructor(@Inject(ENV) env: Env) {
    if (!env.DATABASE_URL) {
      this.logger.warn(
        'DATABASE_URL not set: running without a database (allowed only in APP_ENV=dev)',
      );
      this.sql = null;
      this.db = null;
      return;
    }
    // postgres.js connects lazily, so the app boots even if the database is down.
    this.sql = postgres(env.DATABASE_URL, {
      max: env.DB_POOL_MAX,
      // Supabase pooler runs in transaction mode (Supavisor): prepared statements are unsupported.
      prepare: false,
      ssl: (env.DB_SSL ?? env.APP_ENV !== 'dev') ? 'require' : false,
      idle_timeout: 20,
      connect_timeout: 10,
      onnotice: () => undefined,
    });
    this.db = drizzle(this.sql, { schema });
    if (env.READ_REPLICA_URL) {
      this.readSql = postgres(env.READ_REPLICA_URL, {
        max: env.READ_POOL_MAX,
        prepare: false,
        ssl: (env.DB_SSL ?? env.APP_ENV !== 'dev') ? 'require' : false,
        idle_timeout: 20,
        connect_timeout: 10,
        onnotice: () => undefined,
      });
      this.readDb = drizzle(this.readSql, { schema });
    }
  }

  /** Returns the Drizzle client or throws if no database is configured. */
  get client(): Database {
    if (!this.db) throw new Error('Database is not configured');
    return this.db;
  }

  /**
   * For analytics/report reads that tolerate replica lag (seconds to minutes). The replica when READ_REPLICA_URL is set,
   * otherwise the primary, so callers never branch. Never use it for read-your-writes, locks, or inside a transaction.
   */
  get readClient(): Database {
    return this.readDb ?? this.client;
  }

  async onApplicationShutdown(): Promise<void> {
    await Promise.all([this.sql?.end({ timeout: 5 }), this.readSql?.end({ timeout: 5 })]);
  }
}

@Global()
@Module({ providers: [DbService], exports: [DbService] })
export class DbModule {}
