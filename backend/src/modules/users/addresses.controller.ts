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
import { AddressesService } from './addresses.service.js';
import {
  addressListResponseSchema,
  addressResponseSchema,
  createAddressSchema,
  idParamSchema,
  updateAddressSchema,
  type AddressResponse,
  type CreateAddressInput,
  type UpdateAddressInput,
} from './dto/schemas.js';

const idPipe = new ZodValidationPipe(idParamSchema);

@ApiTags('me')
@ApiBearerAuth()
@UseInterceptors(NoStoreInterceptor)
@Controller('me/addresses')
export class AddressesController {
  constructor(private readonly addresses: AddressesService) {}

  @Get()
  @ApiOperation({ summary: 'List my addresses (max 20)' })
  @ZodOk(addressListResponseSchema)
  list(@CurrentUser() user: AuthUser): Promise<{ items: AddressResponse[] }> {
    return this.addresses.list(user.id);
  }

  @Post()
  @ApiOperation({
    summary: 'Add an address. The first one becomes the default. 409 ADDRESS_LIMIT at 20.',
  })
  @ZodBody(createAddressSchema)
  @ZodCreated(addressResponseSchema)
  create(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(createAddressSchema)) body: CreateAddressInput,
  ): Promise<AddressResponse> {
    return this.addresses.create(user.id, body);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update an address. isDefault: true unsets the others atomically.' })
  @ZodBody(updateAddressSchema)
  @ZodOk(addressResponseSchema)
  update(
    @CurrentUser() user: AuthUser,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(updateAddressSchema)) body: UpdateAddressInput,
  ): Promise<AddressResponse> {
    return this.addresses.update(user.id, id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiOperation({
    summary: 'Delete an address. If it was the default, the oldest remaining becomes default.',
  })
  @ApiNoContentResponse()
  remove(@CurrentUser() user: AuthUser, @Param('id', idPipe) id: string): Promise<void> {
    return this.addresses.remove(user.id, id);
  }
}
