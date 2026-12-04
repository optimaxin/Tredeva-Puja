import { validateEnv } from '../config/env.js';
import { DbService } from './db.module.js';

const PRIMARY = 'postgresql://u:p@primary.example.com:6543/postgres';
const REPLICA = 'postgresql://u:p@replica.example.com:6543/postgres';

describe('DbService.readClient', () => {
  it('is the primary when READ_REPLICA_URL is unset', async () => {
    const svc = new DbService(validateEnv({ APP_ENV: 'dev', DATABASE_URL: PRIMARY, DB_SSL: 'false' }));
    expect(svc.readClient).toBe(svc.client);
    await svc.onApplicationShutdown();
  });

  it('is a separate pool when READ_REPLICA_URL is set', async () => {
    const svc = new DbService(
      validateEnv({ APP_ENV: 'dev', DATABASE_URL: PRIMARY, READ_REPLICA_URL: REPLICA, DB_SSL: 'false' }),
    );
    expect(svc.readClient).not.toBe(svc.client);
    await svc.onApplicationShutdown();
  });

  it('throws without any database, like client', () => {
    const svc = new DbService(validateEnv({ APP_ENV: 'dev' }));
    expect(() => svc.readClient).toThrow('Database is not configured');
  });
});
