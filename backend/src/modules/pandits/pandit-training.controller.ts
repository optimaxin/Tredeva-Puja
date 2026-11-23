import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Ip,
  Param,
  Post,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { NoStoreInterceptor } from '../../common/http/no-store.interceptor.js';
import { ZodBody, ZodOk } from '../../common/validation/zod-openapi.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentUser } from '../auth/decorators.js';
import { RequirePasswordChanged } from '../auth/password-change.guard.js';
import {
  idParamSchema,
  policyViewSchema,
  quizQuestionsSchema,
  quizResultSchema,
  quizSubmissionSchema,
  trainingModuleViewSchema,
  trainingOverviewSchema,
  type QuizSubmissionInput,
} from './dto/schemas.js';
import { LocaleService } from './locale.js';
import { PanditTrainingService } from './pandit-training.service.js';

const idPipe = new ZodValidationPipe(idParamSchema);

@ApiTags('pandit')
@ApiBearerAuth()
// Pandits are vetted by the hiring process, so no phone-OTP gate here (that gate is for booking).
// An admin-issued temporary password must be replaced before anything else works.
@RequirePasswordChanged()
@UseInterceptors(NoStoreInterceptor)
@Controller('pandit')
export class PanditTrainingController {
  constructor(
    private readonly training: PanditTrainingService,
    private readonly locales: LocaleService,
  ) {}

  @Get('training')
  @ApiOperation({
    summary: 'Training modules, policies and whether approval prerequisites are met',
  })
  @ZodOk(trainingOverviewSchema)
  async overview(
    @CurrentUser() user: AuthUser,
    @Headers('accept-language') acceptLanguage: string | undefined,
  ) {
    return this.training.overview(user.id, await this.locales.forUser(user.id, acceptLanguage));
  }

  @Get('training/modules/:id/quiz')
  @ApiOperation({ summary: 'Quiz questions (correct answers are never sent)' })
  @ZodOk(quizQuestionsSchema)
  async quiz(
    @CurrentUser() user: AuthUser,
    @Param('id', idPipe) id: string,
    @Headers('accept-language') acceptLanguage: string | undefined,
  ) {
    return this.training.quiz(user.id, id, await this.locales.forUser(user.id, acceptLanguage));
  }

  @Post('training/modules/:id/video-complete')
  @HttpCode(200)
  @ApiOperation({ summary: 'Mark the module video as watched (idempotent)' })
  @ZodOk(trainingModuleViewSchema)
  async videoComplete(
    @CurrentUser() user: AuthUser,
    @Param('id', idPipe) id: string,
    @Headers('accept-language') acceptLanguage: string | undefined,
  ) {
    return this.training.completeVideo(
      user.id,
      id,
      await this.locales.forUser(user.id, acceptLanguage),
    );
  }

  @Post('training/modules/:id/quiz')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Submit quiz answers (max 10 attempts per module, 429 QUIZ_ATTEMPTS_EXHAUSTED)',
  })
  @ZodBody(quizSubmissionSchema)
  @ZodOk(quizResultSchema)
  submitQuiz(
    @CurrentUser() user: AuthUser,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(quizSubmissionSchema)) body: QuizSubmissionInput,
  ) {
    return this.training.submitQuiz(user.id, id, body);
  }

  @Post('policies/:id/acknowledge')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Acknowledge the newest version of a policy (stores time, IP and user agent)',
  })
  @ZodOk(policyViewSchema)
  async acknowledge(
    @CurrentUser() user: AuthUser,
    @Param('id', idPipe) id: string,
    @Ip() ip: string,
    @Headers('user-agent') userAgent: string | undefined,
    @Headers('accept-language') acceptLanguage: string | undefined,
  ) {
    return this.training.acknowledgePolicy(
      user.id,
      id,
      ip || null,
      userAgent ?? null,
      await this.locales.forUser(user.id, acceptLanguage),
    );
  }
}
