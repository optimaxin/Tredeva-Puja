import { Controller, Get, Query, UseInterceptors } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { NoStoreInterceptor } from '../../common/http/no-store.interceptor.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentUser, Roles } from '../auth/decorators.js';
import { RequirePasswordChanged } from '../auth/password-change.guard.js';
import { pageQuerySchema, type PageQuery } from './dto/schemas.js';
import { PayoutsService } from './payouts.service.js';

/** `GET /pandit/earnings` and `/pandit/earnings/payouts`: the pandit's own money. Never customer PII. */
@ApiTags('pandit')
@ApiBearerAuth()
@Roles('pandit')
@RequirePasswordChanged()
@UseInterceptors(NoStoreInterceptor)
@Controller('pandit/earnings')
export class PanditEarningsController {
  constructor(private readonly payouts: PayoutsService) {}

  @Get()
  @ApiOperation({
    summary:
      'My earnings: pendingPaise (held + payable + batched + failed), paidPaise, deductionsOpenPaise, nextBatchAt and items (cursor)',
  })
  earnings(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(pageQuerySchema)) q: PageQuery,
  ) {
    return this.payouts.panditEarnings(user.id, q);
  }

  @Get('payouts')
  @ApiOperation({
    summary: 'My payouts (cursor): gross, deducted, net, status, UTR once processed',
  })
  list(@CurrentUser() user: AuthUser, @Query(new ZodValidationPipe(pageQuerySchema)) q: PageQuery) {
    return this.payouts.panditPayouts(user.id, q);
  }
}
