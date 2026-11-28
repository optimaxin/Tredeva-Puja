import { Global, Module } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { REDIS_CLIENT } from '../../redis/redis.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { BookingsModule } from '../bookings/bookings.module.js';
import { IdentityDataModule } from '../users/identity-data.module.js';
import { BookingAccessService } from './booking-access.service.js';
import { BookingRooms } from './booking-rooms.js';
import { BookingStatusFanout } from './booking-status-fanout.js';
import { InboundRegistry } from './inbound.js';
import { MemoryKv, REALTIME_KV, RedisKv, type RealtimeKv } from './kv/realtime-kv.js';
import { NotificationsBridge, NOTIFIER } from './notifier.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { DrizzlePanditDirectory, PANDIT_DIRECTORY } from './pandit-directory.js';
import { RateLimiter } from './rate-limiter.js';
import { RealtimeGateway } from './realtime.gateway.js';
import { RealtimePublisherModule } from './realtime-publisher.js';

/**
 * Socket.IO inside the API process (docs/PHASE6_CONTRACT.md, decision 9) and the small shared services the other
 * 6b modules (tracking, chat, trust, calls) build on. Global so they only import their own data modules.
 */
@Global()
@Module({
  imports: [RealtimePublisherModule, BookingsModule, AuthModule, IdentityDataModule, NotificationsModule],
  providers: [
    {
      provide: REALTIME_KV,
      inject: [REDIS_CLIENT],
      useFactory: (redis: Redis | null): RealtimeKv => (redis ? new RedisKv(redis) : new MemoryKv()),
    },
    { provide: PANDIT_DIRECTORY, useClass: DrizzlePanditDirectory },
    { provide: NOTIFIER, useClass: NotificationsBridge },
    InboundRegistry,
    RateLimiter,
    BookingAccessService,
    RealtimeGateway,
    BookingRooms,
    BookingStatusFanout,
  ],
  exports: [
    REALTIME_KV,
    PANDIT_DIRECTORY,
    NOTIFIER,
    InboundRegistry,
    RateLimiter,
    BookingAccessService,
    RealtimeGateway,
    RealtimePublisherModule,
  ],
})
export class RealtimeModule {}
