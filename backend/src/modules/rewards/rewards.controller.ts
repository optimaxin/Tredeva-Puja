import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { NoStoreInterceptor } from '../../common/http/no-store.interceptor.js';
import { Idempotent } from '../../common/idempotency/idempotent.decorator.js';
import { ZodBody } from '../../common/validation/zod-openapi.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import { AdminAuditInterceptor } from '../admin/audit/admin-audit.interceptor.js';
import { Audit, type AuditRecorder } from '../admin/audit/audit-context.js';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentUser, RequirePermissions, Roles } from '../auth/decorators.js';
import { RequirePasswordChanged } from '../auth/password-change.guard.js';
import { RequirePhoneVerified } from '../auth/phone-verified.guard.js';
import {
  adjustSchema,
  adminReferralsQuerySchema,
  applyReferralSchema,
  createConfigSchema,
  idParamSchema,
  pageQuerySchema,
  updateTierSchema,
  type AdjustBody,
  type AdminReferralsQuery,
  type ApplyReferralBody,
  type CreateConfigBody,
  type PageQueryInput,
  type UpdateTierBody,
} from './dto/schemas.js';
import { LoyaltyService } from './loyalty.service.js';
import { MilestonesService } from './milestones.service.js';
import { ReferralService } from './referral.service.js';
import { RewardsAdminService } from './rewards-admin.service.js';

const idPipe = new ZodValidationPipe(idParamSchema);

/** `/me/loyalty` and `/me/referral*` for the signed-in user. Never anyone else's data. */
@ApiTags('rewards')
@ApiBearerAuth()
@UseInterceptors(NoStoreInterceptor)
@Controller('me')
export class MeRewardsController {
  constructor(
    private readonly loyalty: LoyaltyService,
    private readonly referrals: ReferralService,
  ) {}

  @Get('loyalty')
  @ApiOperation({
    summary: 'My loyalty balance (a sum of the ledger) and history, newest first (cursor)',
  })
  loyaltyMe(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(pageQuerySchema)) q: PageQueryInput,
  ) {
    return this.loyalty.me(user.id, q);
  }

  @Get('referral')
  @ApiOperation({ summary: 'My referral code (issued on first use), share text and stats' })
  referral(@CurrentUser() user: AuthUser) {
    return this.referrals.me(user.id);
  }

  // Brute-forcing codes is the abuse here: a tight limit per client on top of the global one.
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('referral/apply')
  @HttpCode(200)
  @RequirePhoneVerified()
  @ApiOperation({ summary: "Apply someone's referral code (once, before my first booking)" })
  @ZodBody(applyReferralSchema)
  apply(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(applyReferralSchema)) body: ApplyReferralBody,
  ) {
    return this.referrals.apply(user.id, body.code);
  }
}

/** `GET /pandit/rewards`: tier, count, next threshold, progress, achieved list. */
@ApiTags('pandit')
@ApiBearerAuth()
@Roles('pandit')
@RequirePasswordChanged()
@UseInterceptors(NoStoreInterceptor)
@Controller('pandit/rewards')
export class PanditRewardsController {
  constructor(private readonly milestones: MilestonesService) {}

  @Get()
  @ApiOperation({
    summary: 'My milestone tier, completed count, next threshold, progress and achieved tiers',
  })
  mine(@CurrentUser() user: AuthUser) {
    return this.milestones.viewFor(user.id);
  }
}

/** `/admin/rewards/*` (`rewards.manage`). Fixed paths are registered before the `:id` / `:userId` ones. */
@ApiTags('admin')
@ApiBearerAuth()
@Roles('admin', 'super_admin', 'staff')
@RequirePermissions('rewards.manage')
@UseInterceptors(NoStoreInterceptor, AdminAuditInterceptor)
@Controller('admin/rewards')
export class RewardsAdminController {
  constructor(private readonly admin: RewardsAdminService) {}

  @Get('tiers')
  @ApiOperation({ summary: 'Milestone tiers (thresholds, names en/hi, bonus, perks)' })
  tiers() {
    return this.admin.tiers();
  }

  @Patch('tiers/:id')
  @ApiOperation({
    summary: 'Edit a tier. Milestones already awarded keep their snapshot. Audited.',
  })
  @ZodBody(updateTierSchema)
  async updateTier(
    @CurrentUser() actor: AuthUser,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(updateTierSchema)) body: UpdateTierBody,
    @Audit() audit: AuditRecorder,
  ) {
    const r = await this.admin.updateTier(actor, id, body, audit.meta);
    audit.markCommitted();
    return r;
  }

  @Get('config')
  @ApiOperation({ summary: 'Loyalty config: active version (placeholder flag) and history' })
  config() {
    return this.admin.config();
  }

  @Post('config')
  @ApiOperation({
    summary: 'Save a NEW loyalty config version (points per rupee, referral points). Audited.',
  })
  @ZodBody(createConfigSchema)
  async createConfig(
    @CurrentUser() actor: AuthUser,
    @Body(new ZodValidationPipe(createConfigSchema)) body: CreateConfigBody,
    @Audit() audit: AuditRecorder,
  ) {
    const r = await this.admin.createConfig(actor, body, audit.meta);
    audit.markCommitted();
    return r;
  }

  @Get('referrals')
  @ApiOperation({ summary: 'Referrals (filters status, userId; cursor)' })
  referrals(@Query(new ZodValidationPipe(adminReferralsQuerySchema)) q: AdminReferralsQuery) {
    return this.admin.referrals(q);
  }

  @Post('loyalty/adjust')
  @HttpCode(200)
  @Idempotent({ required: true })
  @ApiOperation({
    summary: 'Add a signed loyalty adjustment (reason mandatory, never below zero). Audited.',
  })
  @ZodBody(adjustSchema)
  async adjust(
    @CurrentUser() actor: AuthUser,
    @Body(new ZodValidationPipe(adjustSchema)) body: AdjustBody,
    @Audit() audit: AuditRecorder,
  ) {
    const r = await this.admin.adjust(actor, body, audit.meta);
    audit.markCommitted();
    return r;
  }

  @Get('loyalty/:userId')
  @ApiOperation({ summary: "A user's balance and ledger (with admin notes), newest first" })
  userLedger(
    @Param('userId', idPipe) userId: string,
    @Query(new ZodValidationPipe(pageQuerySchema)) q: PageQueryInput,
  ) {
    return this.admin.userLedger(userId, q);
  }
}
