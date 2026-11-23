import { Body, Controller, Get, Put, UseInterceptors } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { NoStoreInterceptor } from '../../common/http/no-store.interceptor.js';
import { ZodBody, ZodOk } from '../../common/validation/zod-openapi.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import { z } from 'zod';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentUser } from '../auth/decorators.js';
import { RequirePasswordChanged } from '../auth/password-change.guard.js';
import {
  availabilitySchema,
  blockedDateSchema,
  blockedDatesSchema,
  onlineSchema,
  weeklySchema,
  weeklyWindowSchema,
  type AvailabilityView,
  type BlockedDatesInput,
  type WeeklyInput,
} from './dto/schemas.js';
import { PanditAvailabilityService } from './pandit-availability.service.js';

const weeklyResponse = z.object({ weekly: z.array(weeklyWindowSchema) });
const blockedResponse = z.object({ blockedDates: z.array(blockedDateSchema) });
const onlineResponse = z.object({ isOnline: z.boolean() });

@ApiTags('pandit')
@ApiBearerAuth()
// Pandits are vetted by the hiring process, so no phone-OTP gate here (that gate is for booking).
// An admin-issued temporary password must be replaced before anything else works.
@RequirePasswordChanged()
@UseInterceptors(NoStoreInterceptor)
@Controller('pandit/availability')
export class PanditAvailabilityController {
  constructor(private readonly availability: PanditAvailabilityService) {}

  @Get()
  @ApiOperation({ summary: 'My online flag, weekly schedule and blocked dates' })
  @ZodOk(availabilitySchema)
  get(@CurrentUser() user: AuthUser): Promise<AvailabilityView> {
    return this.availability.get(user.id);
  }

  @Put('weekly')
  @ApiOperation({
    summary: 'Replace the weekly schedule (IST, 30-minute steps, max 3 windows a day)',
  })
  @ZodBody(weeklySchema)
  @ZodOk(weeklyResponse)
  weekly(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(weeklySchema)) body: WeeklyInput,
  ) {
    return this.availability.putWeekly(user.id, body);
  }

  @Put('blocked-dates')
  @ApiOperation({ summary: 'Replace the list of blocked dates (today or later, max 120)' })
  @ZodBody(blockedDatesSchema)
  @ZodOk(blockedResponse)
  blocked(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(blockedDatesSchema)) body: BlockedDatesInput,
  ) {
    return this.availability.putBlocked(user.id, body);
  }

  @Put('online')
  @ApiOperation({
    summary: 'Go online or offline. Approved pandits only; going online needs a weekly schedule.',
  })
  @ZodBody(onlineSchema)
  @ZodOk(onlineResponse)
  online(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(onlineSchema)) body: { online: boolean },
  ) {
    return this.availability.setOnline(user.id, body.online);
  }
}
