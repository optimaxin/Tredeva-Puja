import { Controller, Get, Header, Inject } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { ZodOk } from '../../../common/validation/zod-openapi.js';
import { Public } from '../../auth/decorators.js';
import { publicRefundPolicySchema } from '../dto/schemas.js';
import {
  BOOKINGS_REPOSITORY,
  type BookingsRepository,
} from '../repositories/bookings.repository.js';

/**
 * The active refund policy in a customer-safe shape. No login, cacheable. Declared BEFORE `BookingsController` in the
 * module so `/bookings/refund-policy` is not captured by `/bookings/:id`.
 */
@ApiTags('bookings')
@Public()
@Controller('bookings/refund-policy')
export class RefundPolicyController {
  constructor(@Inject(BOOKINGS_REPOSITORY) private readonly repo: BookingsRepository) {}

  @Get()
  @Header('Cache-Control', 'public, max-age=60, s-maxage=300, stale-while-revalidate=600')
  @ApiOperation({
    summary:
      'Cancellation refund percentages (basis points). Show the numbers only when isPlaceholder is false.',
  })
  @ZodOk(publicRefundPolicySchema)
  async get() {
    const policy = await this.repo.getActiveRefundPolicy();
    const d = policy.data;
    return {
      freeCancelHoursBefore: d.freeCancelHoursBefore,
      beforeAssignmentBps: d.beforeAssignmentBps,
      afterAssignmentBps: d.afterAssignmentBps,
      afterDispatchBps: d.afterDispatchBps,
      afterStartBps: d.afterStartBps,
      isPlaceholder: policy.isPlaceholder,
    };
  }
}
