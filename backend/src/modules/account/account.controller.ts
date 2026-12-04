import { Body, Controller, Delete, HttpCode, Req, UseInterceptors } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { getRequestId } from '../../common/http/request-id.js';
import { z } from 'zod';
import { NoStoreInterceptor } from '../../common/http/no-store.interceptor.js';
import { ZodBody, ZodOk } from '../../common/validation/zod-openapi.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentUser } from '../auth/decorators.js';
import { AccountDeletionService, type DeleteResult } from './account-deletion.service.js';

export const deleteAccountSchema = z.strictObject({ confirm: z.literal('DELETE') });
const deleteAccountResultSchema = z.object({ status: z.literal('deleted'), deletedAt: z.string() });

@ApiTags('me')
@ApiBearerAuth()
@UseInterceptors(NoStoreInterceptor)
@Controller('me')
export class AccountController {
  constructor(private readonly deletion: AccountDeletionService) {}

  @Delete()
  @HttpCode(200)
  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Delete my account (customer or pandit): anonymises the profile and removes sign-in',
    description:
      '409 ACCOUNT_HAS_ACTIVE_BOOKINGS | ACCOUNT_HAS_OPEN_SUBSCRIPTION | ACCOUNT_HAS_PENDING_PAYOUTS while something is unsettled; 403 ACCOUNT_DELETION_NOT_ALLOWED for staff. Bookings, invoices and ledger rows are retained, detached from any personal data. Irreversible.',
  })
  @ZodBody(deleteAccountSchema)
  @ZodOk(deleteAccountResultSchema)
  delete(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(deleteAccountSchema)) _body: z.infer<typeof deleteAccountSchema>,
    @Req() req: Request,
  ): Promise<DeleteResult> {
    return this.deletion.deleteAccount(user.id, { requestId: getRequestId(req), ip: req.ip ?? null });
  }
}
