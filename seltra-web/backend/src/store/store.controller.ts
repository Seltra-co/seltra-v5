//seltra-web/backend/src/store/store.controller.ts
import { BadRequestException, Body, Controller, Delete, Get, Headers, HttpCode, Param, Patch, Post, Query, Sse } from '@nestjs/common'
import { StoreService } from './store.service'
import { BuildEventsService } from './build-events.service'
import { planFromPrompt } from '../ai/agents/business-planner.agent'
import { understandAttachments } from '../ai/agents/attachment-reader'
import { Type } from 'class-transformer'
import { ArrayMaxSize, IsArray, IsObject, IsNumber, IsOptional, IsString, MaxLength, ValidateIf, ValidateNested } from 'class-validator'

// The global ValidationPipe runs with whitelist + forbidNonWhitelisted, which rejects every property of a DTO that
// carries no validation metadata. Every accepted field must therefore be declared here with a decorator.
class DeliveryTierDto {
  @IsString() @MaxLength(80) id!: string
  @IsString() @MaxLength(120) label!: string
  @IsString() @MaxLength(500) description!: string
  @IsNumber() priceFrom!: number
  @IsString() @MaxLength(8) currency!: string
  @IsOptional() @IsArray() @ArrayMaxSize(100) @IsString({ each: true }) @MaxLength(120, { each: true }) areas?: string[]
  @IsOptional() @IsString() @MaxLength(120) etaLabel?: string
}

class PlannerAnswersDto {
  fulfillment_mode?: string
  contact_number?: string
  delivery_tiers?: string
  product_variants?: string
}

class CreateStoreDto {
  name!: string
  businessType?: string
  targetAudience?: string
  prompt!: string
  plannerAnswers?: PlannerAnswersDto
  requestedProductCount?: number
  requestedCategories?: string[]
}

class UpdateStoreDto {
  @IsOptional() @IsString() @MaxLength(120)
  name?: string
  /** Subdomain rename (the dashboard's Publish panel). Format and uniqueness are checked in StoreService.update. */
  @IsOptional() @IsString() @MaxLength(63)
  slug?: string
  @IsOptional() @IsString() @MaxLength(120)
  businessType?: string
  @IsOptional() @IsString() @MaxLength(500)
  targetAudience?: string
  @IsOptional() @IsString() @MaxLength(80)
  region?: string
  @IsOptional() @IsString() @MaxLength(80)
  country?: string
  @IsOptional() @IsString() @MaxLength(40)
  language?: string
  @IsOptional() @IsArray() @ArrayMaxSize(100) @IsString({ each: true }) @MaxLength(160, { each: true })
  dismissedAnnouncements?: string[]
  @IsOptional() @IsArray() @ArrayMaxSize(100) @IsString({ each: true }) @MaxLength(160, { each: true })
  disabledConnectors?: string[]
  @IsOptional() @IsString() @MaxLength(60)
  payoutMethod?: string
  @IsOptional() @IsString() @MaxLength(120)
  payoutProvider?: string
  @IsOptional() @IsString() @MaxLength(60)
  payoutProviderCode?: string
  @IsOptional() @IsString() @MaxLength(120)
  payoutAccount?: string
  @IsOptional() @IsString() @MaxLength(40)
  fulfillmentMode?: string
  @IsOptional() @IsString() @MaxLength(60)
  contactPhone?: string
  @IsOptional() @IsString() @MaxLength(500)
  pickupAddress?: string
  @IsOptional() @IsString() @MaxLength(1000)
  pickupInstructions?: string
  @IsOptional() @IsString() @MaxLength(200)
  deliveryDays?: string
  @IsOptional() @IsString() @MaxLength(200)
  deliveryEstimate?: string
  @IsOptional() @IsString() @MaxLength(500)
  deliveryFeeNote?: string
  @ValidateIf((_, value) => value !== undefined && value !== null) @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => DeliveryTierDto)
  deliveryTiers?: DeliveryTierDto[] | null
}

class UpdateFulfillmentDto {
  @IsOptional() @IsString() @MaxLength(40)
  fulfillmentMode?: string
  @IsOptional() @IsString() @MaxLength(60)
  contactPhone?: string
  @IsOptional() @IsString() @MaxLength(500)
  pickupAddress?: string
  @IsOptional() @IsString() @MaxLength(1000)
  pickupInstructions?: string
  @IsOptional() @IsString() @MaxLength(200)
  deliveryDays?: string
  @IsOptional() @IsString() @MaxLength(200)
  deliveryEstimate?: string
  @IsOptional() @IsString() @MaxLength(500)
  deliveryFeeNote?: string
  @ValidateIf((_, value) => value !== undefined && value !== null) @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => DeliveryTierDto)
  deliveryTiers?: DeliveryTierDto[] | null
  /** The merchant's delivery pricing (mode, fee, free-over, zones). Validated and normalised in StoreService. */
  @ValidateIf((_, value) => value !== undefined && value !== null) @IsObject()
  deliveryRules?: Record<string, unknown> | null
}

@Controller('seltra/store')
export class StoreController {
  constructor(
    private readonly storeService: StoreService,
    private readonly buildEvents: BuildEventsService,
  ) {}

  @Post()
  async create(@Body() body: CreateStoreDto, @Headers('authorization') authorization?: string) {
    const store = await this.storeService.create(body, authorization)
    return { store }
  }

  @Post('core-workspace')
  async createCoreWorkspace(@Body() body: { name?: string; prompt?: string; mode?: string }, @Headers('authorization') authorization?: string) {
    const store = await this.storeService.createCoreWorkspace(body, authorization)
    return { store }
  }

  @Post('build')
  @HttpCode(202)
  startBuild(@Body() body: CreateStoreDto, @Headers('authorization') authorization?: string) {
    const ctx = this.buildEvents.createSession()
    ctx.emit({ type: 'log', message: `Build session ${ctx.buildId} started.` })
    this.storeService.create(body, authorization, ctx)
      .then((store) => {
        return this.storeService.findByIdOrSlug(store.id ?? store.slug)
      })
      .then((freshStore) => {
        ctx.emit({ type: 'preview', url: freshStore.storeUrl ?? `${freshStore.slug}.seltra.co`, store: freshStore })
        ctx.emit({ type: 'done', store: freshStore })
      })
      .catch((error) => {
        ctx.emit({ type: 'error', message: error instanceof Error ? error.message : String(error) })
      })
    return { buildId: ctx.buildId }
  }

  @Post('plan')
  async plan(@Body() body: { prompt: string; attachments?: unknown }, @Headers('authorization') authorization?: string) {
    const attached = Array.isArray(body?.attachments) && body.attachments.length > 0
    if (!body?.prompt?.trim() && !attached) throw new BadRequestException('Prompt is required')
    const context = await this.storeService.merchantPlanContext(authorization).catch(() => null)
    const understanding = attached ? await understandAttachments(body.attachments) : null
    return planFromPrompt(body.prompt?.trim() || 'Build what the attached files show.', context, understanding)
  }

  @Get('check-limit')
  async checkLimit(@Headers('authorization') authorization?: string) {
    const result = await this.storeService.checkStoreCreationLimit(authorization)
    return result
  }

  @Sse('build/:id/events')
  streamBuild(@Param('id') id: string, @Query('after') after?: string) {
    const sequence = Number.isFinite(Number(after)) ? Math.max(0, Number(after)) : 0
    return this.buildEvents.stream(id, sequence)
  }

  @Get()
  async findMine(@Headers('authorization') authorization?: string) {
    const stores = await this.storeService.findMine(authorization)
    return stores.map((s) => ({
      ...s,
      storefrontCode: s.storefrontCode ?? null,
      storefrontVersion: s.storefrontVersion ?? 0,
      manifest: s.manifest ?? null,
      heroSource: s.heroSource ?? null,
      navSource: s.navSource ?? null,
    }))
  }

  @Get(':slug')
  async findOne(@Param('slug') slug: string) {
    const store = await this.storeService.findBySlug(slug)
    return {
      ...store,
      storefrontCode: store.storefrontCode ?? null,
      storefrontVersion: store.storefrontVersion ?? 0,
      manifest: store.manifest ?? null,
      heroSource: store.heroSource ?? null,
      navSource: store.navSource ?? null,
    }
  }

  @Get(':id/visits')
  siteVisits(
    @Param('id') id: string,
    @Query('days') days?: string,
    @Headers('authorization') authorization?: string,
  ) {
    const range = Number(days)
    return this.storeService.siteVisits(id, Number.isFinite(range) && range > 0 ? Math.min(90, Math.trunc(range)) : 7, authorization)
  }

  @Patch(':id')
  update(
    @Param('id') id: string,
    @Body() body: UpdateStoreDto,
    @Headers('authorization') authorization?: string,
  ) {
    return this.storeService.update(id, body, authorization)
  }

  // Dedicated endpoint merchants hit from Settings to fill in / edit
  // delivery-day copy, pickup address, or switch fulfillment mode after
  // the store's already live — not just at creation time.
  @Get(':id/delivery')
  delivery(@Param('id') id: string, @Headers('authorization') authorization?: string) {
    return this.storeService.delivery(id, authorization)
  }

  @Patch(':id/fulfillment')
  updateFulfillment(
    @Param('id') id: string,
    @Body() body: UpdateFulfillmentDto,
    @Headers('authorization') authorization?: string,
  ) {
    return this.storeService.update(id, body, authorization)
  }

  @Delete(':id')
  delete(@Param('id') id: string, @Headers('authorization') authorization?: string, @Headers('x-seltra-run-id') runId?: string) {
    return this.storeService.delete(id, authorization, runId)
  }

  @Post(':id/regenerate')
  @HttpCode(200)
  async regenerateStorefront(
    @Param('id') id: string,
    @Headers('authorization') authorization?: string,
  ) {
    await this.storeService.regenerateStorefrontCodeForOwner(id, authorization)
    return { success: true, message: 'Storefront regeneration queued' }
  }
}
