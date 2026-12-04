import { Body, Controller, Get, Inject, Put, UseInterceptors } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { NoStoreInterceptor } from '../../../common/http/no-store.interceptor.js';
import { ZodBody, ZodOk } from '../../../common/validation/zod-openapi.js';
import { ZodValidationPipe } from '../../../common/validation/zod-validation.pipe.js';
import type { AuthUser } from '../../auth/auth.types.js';
import { CurrentUser } from '../../auth/decorators.js';
import { USERS_REPOSITORY, type UsersRepository } from '../../users/repositories/users.repository.js';
import { whatsappNeedsVerifiedPhone, whatsappUnavailable } from '../errors.js';
import { WhatsappConsentService, type WhatsappConsentView } from './whatsapp-consent.service.js';

export const whatsappConsentBodySchema = z.strictObject({ optIn: z.boolean() });
const whatsappConsentViewSchema = z.object({
  available: z.boolean(),
  hasVerifiedPhone: z.boolean(),
  status: z.enum(['opted_in', 'opted_out', 'none']),
  changedAt: z.string().nullable(),
});

/** The signed-in user's WhatsApp consent: read it, turn it on or off. Opting out is always allowed. */
@ApiTags('me')
@ApiBearerAuth()
@UseInterceptors(NoStoreInterceptor)
@Controller('me/whatsapp')
export class MeWhatsappController {
  constructor(
    private readonly consent: WhatsappConsentService,
    @Inject(USERS_REPOSITORY) private readonly users: UsersRepository,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Do I receive WhatsApp messages, and can I turn them on' })
  @ZodOk(whatsappConsentViewSchema)
  async get(@CurrentUser() auth: AuthUser): Promise<WhatsappConsentView> {
    return this.consent.view(await this.requireUser(auth));
  }

  @Put()
  @ApiOperation({ summary: 'Opt in to (or out of) WhatsApp messages on my verified phone number' })
  @ZodBody(whatsappConsentBodySchema)
  @ZodOk(whatsappConsentViewSchema)
  async set(
    @CurrentUser() auth: AuthUser,
    @Body(new ZodValidationPipe(whatsappConsentBodySchema)) body: z.infer<typeof whatsappConsentBodySchema>,
  ): Promise<WhatsappConsentView> {
    const user = await this.requireUser(auth);
    if (body.optIn) {
      const change = await this.consent.optIn(user, 'app');
      if (change === 'unavailable') throw whatsappUnavailable();
      if (change === 'no_verified_phone') throw whatsappNeedsVerifiedPhone();
    } else {
      await this.consent.optOut(user.id, 'app');
    }
    return this.consent.view(user);
  }

  private async requireUser(auth: AuthUser) {
    const user = await this.users.findById(auth.id);
    if (!user) throw whatsappUnavailable();
    return user;
  }
}
