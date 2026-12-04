import { Module } from '@nestjs/common';
import { DrizzleReviewsRepository } from './drizzle/drizzle-reviews.repository.js';
import { REVIEWS_REPOSITORY } from './reviews.repository.js';

/** Persistence for reviews and review calls, bound to the interface. Tests override the token. */
@Module({
  providers: [{ provide: REVIEWS_REPOSITORY, useClass: DrizzleReviewsRepository }],
  exports: [REVIEWS_REPOSITORY],
})
export class ReviewsDataModule {}
