import { Controller, Get, Query, UseInterceptors } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { NoStoreInterceptor } from '../../common/http/no-store.interceptor.js';
import { ZodOk } from '../../common/validation/zod-openapi.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentUser } from '../auth/decorators.js';
import {
  panditPenaltyListQuerySchema,
  panditPenaltyListSchema,
  type PanditPenaltyListQuery,
} from './dto/ops-schemas.js';
import { PenaltyService } from './penalty.service.js';

/**
 * The pandit's own warnings and penalties with the reason text. No @Roles on purpose: a suspension revokes the `pandit`
 * role (verification state machine), and a suspended pandit must still see why. Non-pandits get 404 PANDIT_NOT_FOUND.
 */
@ApiTags('pandit')
@ApiBearerAuth()
@UseInterceptors(NoStoreInterceptor)
@Controller('pandit/penalties')
export class PanditPenaltiesController {
  constructor(private readonly penalties: PenaltyService) {}

  @Get()
  @ApiOperation({ summary: 'My approved penalties, newest first (cursor)' })
  @ZodOk(panditPenaltyListSchema)
  list(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(panditPenaltyListQuerySchema)) q: PanditPenaltyListQuery,
  ) {
    return this.penalties.forPandit(user.id, q);
  }
}
