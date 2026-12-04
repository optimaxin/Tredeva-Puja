import { Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { LoggerModule } from 'nestjs-pino';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter.js';
import { CryptoModule } from './common/crypto/crypto.module.js';
import { IdempotencyModule } from './common/idempotency/idempotency.module.js';
import { buildLoggerParams } from './common/logging/logger.config.js';
import { AppThrottlerModule } from './common/throttler/app-throttler.module.js';
import { ConfigModule, ENV } from './config/config.module.js';
import type { Env } from './config/env.schema.js';
import { DbModule } from './db/db.module.js';
import { GeoModule } from './modules/geo/geo.module.js';
import { HealthModule } from './health/health.module.js';
import { MetaModule } from './meta/meta.module.js';
import { AdminModule } from './modules/admin/admin.module.js';
import { HiringModule } from './modules/hiring/hiring.module.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { BookingsModule } from './modules/bookings/bookings.module.js';
import { CallsModule } from './modules/calls/calls.module.js';
import { CatalogModule } from './modules/catalog/catalog.module.js';
import { ChadawaModule } from './modules/chadawa/chadawa.module.js';
import { ChatModule } from './modules/chat/chat.module.js';
import { DispatchModule } from './modules/dispatch/dispatch.module.js';
import { LibraryModule } from './modules/library/library.module.js';
import { LiveVideoModule } from './modules/live-video/live-video.module.js';
import { NotificationsModule } from './modules/notifications/notifications.module.js';
import { AccountModule } from './modules/account/account.module.js';
import { PanditsModule } from './modules/pandits/pandits.module.js';
import { PayoutsModule } from './modules/payouts/payouts.module.js';
import { RealtimeModule } from './modules/realtime/realtime.module.js';
import { SamagriModule } from './modules/samagri/samagri.module.js';
import { SettlementsModule } from './modules/settlements/settlements.module.js';
import { StaffModule } from './modules/staff/staff.module.js';
import { TemplePortalModule } from './modules/temple-portal/temple-portal.module.js';
import { TemplePujasModule } from './modules/temple-pujas/temple-pujas.module.js';
import { RewardsModule } from './modules/rewards/rewards.module.js';
import { ReviewsModule } from './modules/reviews/reviews.module.js';
import { SubscriptionsModule } from './modules/subscriptions/subscriptions.module.js';
import { TemplesModule } from './modules/temples/temples.module.js';
import { TrackingModule } from './modules/tracking/tracking.module.js';
import { TrustModule } from './modules/trust/trust.module.js';
import { UsersModule } from './modules/users/users.module.js';
import { MetricsModule } from './metrics/metrics.module.js';
import { QueueModule } from './queue/queue.module.js';
import { RedisModule } from './redis/redis.module.js';
import { WorkersModule } from './workers/workers.module.js';

@Module({
  imports: [
    ConfigModule.forRoot(),
    LoggerModule.forRootAsync({
      inject: [ENV],
      useFactory: (env: Env) => buildLoggerParams(env),
    }),
    RedisModule,
    QueueModule,
    DbModule,
    CryptoModule,
    AppThrottlerModule,
    // After the throttler: its guard must run before AuthGuard. Then AuthModule registers
    // AuthGuard and RolesGuard (in that order) as global guards.
    AuthModule,
    IdempotencyModule,
    MetricsModule,
    HealthModule,
    MetaModule,
    UsersModule,
    AccountModule,
    GeoModule,
    AdminModule,
    StaffModule,
    PanditsModule,
    HiringModule,
    CatalogModule,
    BookingsModule,
    NotificationsModule,
    DispatchModule,
    // Slice 6b: Socket.IO gateway, live tracking, chat, trust flags, in-app calls.
    RealtimeModule,
    TrackingModule,
    TrustModule,
    ChatModule,
    CallsModule,
    // Slice 7a: temples (directory, onboarding, Razorpay Route) and chadawa (offerings, split payments, receipts).
    TemplesModule,
    ChadawaModule,
    // Slice 7b: temple puja calendar, booking, stream links, and per-temple settlement reports.
    TemplePujasModule,
    SettlementsModule,
    // Slice 8a: live video puja (join window, video token, dual recording consent, LiveKit room/egress/webhook, retention).
    LiveVideoModule,
    // Slice 8c: premium subscriptions (Razorpay Subscriptions), subscription.* webhook events, hourly reconcile, ENTITLEMENT_SERVICE.
    SubscriptionsModule,
    // Slice 8b: recorded library (public list, playback authorisation, admin upload + transcode queue).
    LibraryModule,
    // Temple portal: admin-issued temple logins, stats, lists, direct decisions and change requests.
    TemplePortalModule,
    // Slice 9d: pandit milestone tiers, append-only loyalty ledger (LOYALTY_PORT), referrals.
    RewardsModule,
    ReviewsModule,
    // Slice 9e: samagri kits, pickup points, stock, Ed25519 QR units, public verify, pandit scan.
    SamagriModule,
    // Slice 9b: pandit earnings, ledger, weekly payout batches (approval gate), RazorpayX payouts, deductions (DEDUCTION_PORT, BONUS_PORT).
    PayoutsModule,
    WorkersModule,
  ],
  providers: [{ provide: APP_FILTER, useClass: AllExceptionsFilter }],
})
export class AppModule {}
