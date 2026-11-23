import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiNoContentResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { NoStoreInterceptor } from '../../common/http/no-store.interceptor.js';
import { ZodBody, ZodCreated, ZodOk } from '../../common/validation/zod-openapi.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentUser } from '../auth/decorators.js';
import {
  createFamilyMemberSchema,
  familyMemberListResponseSchema,
  familyMemberResponseSchema,
  idParamSchema,
  updateFamilyMemberSchema,
  type CreateFamilyMemberInput,
  type FamilyMemberResponse,
  type UpdateFamilyMemberInput,
} from './dto/schemas.js';
import { FamilyMembersService } from './family-members.service.js';

const idPipe = new ZodValidationPipe(idParamSchema);

@ApiTags('me')
@ApiBearerAuth()
@UseInterceptors(NoStoreInterceptor)
@Controller('me/family-members')
export class FamilyMembersController {
  constructor(private readonly members: FamilyMembersService) {}

  @Get()
  @ApiOperation({ summary: 'List my family members (max 30)' })
  @ZodOk(familyMemberListResponseSchema)
  list(@CurrentUser() user: AuthUser): Promise<{ items: FamilyMemberResponse[] }> {
    return this.members.list(user.id);
  }

  @Post()
  @ApiOperation({ summary: 'Add a family member. 409 FAMILY_MEMBER_LIMIT at 30.' })
  @ZodBody(createFamilyMemberSchema)
  @ZodCreated(familyMemberResponseSchema)
  create(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(createFamilyMemberSchema)) body: CreateFamilyMemberInput,
  ): Promise<FamilyMemberResponse> {
    return this.members.create(user.id, body);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update a family member' })
  @ZodBody(updateFamilyMemberSchema)
  @ZodOk(familyMemberResponseSchema)
  update(
    @CurrentUser() user: AuthUser,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(updateFamilyMemberSchema)) body: UpdateFamilyMemberInput,
  ): Promise<FamilyMemberResponse> {
    return this.members.update(user.id, id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Delete a family member' })
  @ApiNoContentResponse()
  remove(@CurrentUser() user: AuthUser, @Param('id', idPipe) id: string): Promise<void> {
    return this.members.remove(user.id, id);
  }
}
