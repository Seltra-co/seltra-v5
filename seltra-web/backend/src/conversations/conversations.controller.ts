//backend/src/conversations/conversations.controller.ts
import { Body, Controller, Delete, Get, Headers, Param, Patch, Post, Query } from '@nestjs/common'
import { IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator'
import { ConversationsService } from './conversations.service'

class CreateConversationDto {
  @IsString()
  @MaxLength(60)
  title!: string

  @IsOptional()
  @IsString()
  @MaxLength(64)
  storeId?: string
}

class LinkStoreDto {
  @IsString()
  @MaxLength(64)
  storeId!: string
}

class CreateMessageDto {
  @IsIn(['user', 'assistant'])
  role!: 'user' | 'assistant'

  @IsString()
  @MinLength(1)
  @MaxLength(100_000)
  content!: string

  @IsOptional()
  @IsIn(['build', 'plan', 'chat'])
  mode?: 'build' | 'plan' | 'chat'
}

@Controller('conversations')
export class ConversationsController {
  constructor(private readonly conversationsService: ConversationsService) {}

  @Get()
  list(
    @Headers('authorization') authorization?: string,
    @Query('order') order?: string,
    @Query('storeId') storeId?: string,
    @Query('limit') limit?: string,
  ) {
    return this.conversationsService.list(authorization, order, storeId || undefined, limit ? Number(limit) : undefined)
  }

  @Post()
  create(@Body() body: CreateConversationDto, @Headers('authorization') authorization?: string) {
    return this.conversationsService.create(body.title, authorization, body.storeId)
  }

  @Patch(':id/store')
  linkStore(@Param('id') id: string, @Body() body: LinkStoreDto, @Headers('authorization') authorization?: string) {
    return this.conversationsService.linkStore(id, body.storeId, authorization)
  }

  @Get(':id/messages')
  messages(@Param('id') id: string, @Headers('authorization') authorization?: string) {
    return this.conversationsService.messages(id, authorization)
  }

  @Delete(':id')
  delete(@Param('id') id: string, @Headers('authorization') authorization?: string) {
    return this.conversationsService.delete(id, authorization)
  }

  @Post(':id/messages')
  createMessage(
    @Param('id') id: string,
    @Body() body: CreateMessageDto,
    @Headers('authorization') authorization?: string,
  ) {
    return this.conversationsService.createMessage(id, body, authorization)
  }
}
