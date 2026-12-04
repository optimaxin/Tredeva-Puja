import { Module, type OnModuleInit } from '@nestjs/common';
import { AdminAuditInterceptor } from '../admin/audit/admin-audit.interceptor.js';
import { AuthModule } from '../auth/auth.module.js';
import { BookingsModule } from '../bookings/bookings.module.js';
import { TransitionObservers } from '../bookings/transition-observers.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { IdentityDataModule } from '../users/identity-data.module.js';
import { ReviewCallsService } from './review-calls.service.js';
import { ReviewsAdminService } from './reviews-admin.service.js';
import { ReviewsDataModule } from './reviews-data.module.js';
import { ReviewsJobs } from './reviews-jobs.service.js';
import { ReviewsAdminController, PublicReviewsController, ReviewsController } from './reviews.controllers.js';
import { ReviewsHandlers } from './reviews.handlers.js';
import { ReviewsService } from './reviews.service.js';

/**
 * Reviews and the review-call queue (slice 9a). Optional cross-slice ports (`LOYALTY_PORT`, `TRUST_FLAG_PORT`) are looked up
 * through the global injector by token: if their owner modules are imported by the app they resolve, otherwise points / flags are off.
 * The worker module registers ReviewsHandlers (src/workers/workers.module.ts).
 */
@Module({
  imports: [ReviewsDataModule, BookingsModule, NotificationsModule, IdentityDataModule, AuthModule],
  controllers: [ReviewsController, PublicReviewsController, ReviewsAdminController],
  providers: [ReviewsService, ReviewsAdminService, ReviewCallsService, ReviewsJobs, ReviewsHandlers, AdminAuditInterceptor],
  exports: [ReviewsDataModule, ReviewsHandlers, ReviewsJobs],
})
export class ReviewsModule implements OnModuleInit {
  constructor(
    private readonly observers: TransitionObservers,
    private readonly jobs: ReviewsJobs,
  ) {}

  onModuleInit(): void {
    this.observers.register((n) => this.jobs.onTransition(n));
  }
}
