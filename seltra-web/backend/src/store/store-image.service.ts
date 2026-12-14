//store/store-image.service.ts
import { Injectable, BadRequestException, NotFoundException, Logger, ServiceUnavailableException } from '@nestjs/common'
import { prisma } from '../db'
import { PublishPublicationStatus } from '@prisma/client'
import { requestShowcaseRefresh } from '../showcase/showcase-refresh'
import { validateImageUrl } from '../common/image-validation'
import { readLimited, safeFetch, UnsafeUrlError } from '../common/safe-fetch'

/** Largest merchant image we copy to Cloudinary. */
const MAX_REHOST_BYTES = 15 * 1024 * 1024
import { uploadImageBuffer } from './cloudinary.service'
import { generateHeroImage, generateProductImage } from '../ai/providers/cloudflare-images'
import { buildImagePromptPrefix } from '../ai/agents/dna.agent'
import type { StoreDNA } from '../types/store-dna'
import { TenantEventsService } from '../internal-ops/events/tenant-events.service'

const FETCH_TIMEOUT_MS = 15_000

@Injectable()
export class StoreImageService {
  private readonly logger = new Logger(StoreImageService.name)

  constructor(private readonly tenantEvents: TenantEventsService) {}

  // ── Hero image ──────────────────────────────────────────────────────────

  async regenerateHeroImage(tenantId: string, stylePrompt?: string) {
    const tenant = await prisma.tenant.findUnique({ where: { id: tenantId } })
    if (!tenant) throw new NotFoundException('Store not found')

    const dna = tenant.storeDNA as StoreDNA | null
    const promptPrefix = dna
      ? buildImagePromptPrefix(dna)
      : 'Professional commercial photography, polished ecommerce brand visuals'
    const prompt = [
      promptPrefix,
      `hero lifestyle photograph for ${tenant.name}`,
      tenant.businessType ?? 'general retail',
      stylePrompt,
    ].filter(Boolean).join(', ')

    const url = await generateHeroImage(prompt)
    if (!url) {
      throw new BadRequestException(
        'Could not generate a hero image right now — image generation is temporarily unavailable. Try again shortly.',
      )
    }
    await this.saveHeroImageUrl(tenantId, url)
    return { url, source: 'generated' as const }
  }

  async setHeroImageUrl(tenantId: string, requestedUrl: string) {
    const tenant = await prisma.tenant.findUnique({ where: { id: tenantId } })
    if (!tenant) throw new NotFoundException('Store not found')

    const finalUrl = await this.rehostExternalImage(requestedUrl, `seltra/${tenantId}/hero/${Date.now()}`)
    await this.saveHeroImageUrl(tenantId, finalUrl)
    return { url: finalUrl, source: 'provided-url' as const }
  }

  async setHeroSnapshotUrl(tenantId: string, snapshotUrl: string, coreAppId?: number) {
    const tenant = await prisma.tenant.findUnique({ where: { id: tenantId } })
    if (!tenant) throw new NotFoundException('Store not found')

    let finalUrl: string
    if (snapshotUrl.startsWith('data:image/')) {
      const match = snapshotUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/)
      if (!match) throw new BadRequestException('The preview snapshot is not a valid base64 image.')
      if (match[1].toLowerCase() === 'image/webp') {
        finalUrl = await this.uploadProjectHeroToR2(tenantId, match[2])
      } else {
        const uploaded = await uploadImageBuffer(
          match[2],
          match[1],
          `seltra/${tenantId}/hero-snapshot/${Date.now()}`,
        )
        finalUrl = uploaded.secure_url
      }
    } else {
      finalUrl = await this.rehostExternalImage(snapshotUrl, `seltra/${tenantId}/hero-snapshot/${Date.now()}`)
    }
    const now = new Date()
    await prisma.tenant.update({
      where: { id: tenantId },
      data: { heroSnapshotUrl: finalUrl, heroSnapshotUpdatedAt: now, updatedAt: now },
    })

    if (Number.isSafeInteger(coreAppId) && Number(coreAppId) > 0) {
      await prisma.tenantApp.updateMany({
        where: { tenantId, coreAppId: Number(coreAppId) },
        data: { heroSnapshotUrl: finalUrl, heroSnapshotUpdatedAt: now, updatedAt: now },
      })
    }

    // A live store joins the Businesses page only once it has a picture, which is often saved just after publish.
    const live = await prisma.tenantApp.count({ where: { tenantId, publicationStatus: PublishPublicationStatus.PUBLISHED } }).catch(() => 0)
    if (live > 0) requestShowcaseRefresh('store picture saved')
    void this.tenantEvents.recordForTenant(tenantId, 'theme_updated', { source: 'hero_snapshot_capture' })
    return { url: finalUrl, updatedAt: now.toISOString() }
  }

  private async uploadProjectHeroToR2(tenantId: string, base64: string): Promise<string> {
    const gatewayUrl = (process.env.CORE_PUBLIC_URL ?? '').replace(/\/+$/, '')
    const serviceSecret = process.env.CORE_SERVICE_SECRET ?? ''
    if (!gatewayUrl || serviceSecret.length < 32) {
      throw new ServiceUnavailableException('Durable project preview storage is not configured.')
    }

    let response: Response
    try {
      response = await fetch(`${gatewayUrl}/internal/projects/hero-snapshot`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-core-service-secret': serviceSecret,
        },
        body: JSON.stringify({ projectId: tenantId, base64 }),
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      })
    } catch (error) {
      this.logger.warn(`Project preview upload failed for ${tenantId}: ${error instanceof Error ? error.name : 'unknown'}`)
      throw new ServiceUnavailableException('Could not save the project preview to durable storage.')
    }

    const result = await response.json().catch(() => null) as { url?: unknown } | null
    if (!response.ok || typeof result?.url !== 'string') {
      this.logger.warn(`Project preview upload failed for ${tenantId} (HTTP ${response.status}).`)
      throw new ServiceUnavailableException('Could not save the project preview to durable storage.')
    }

    let storedUrl: URL
    let expectedOrigin: string
    try {
      storedUrl = new URL(result.url)
      expectedOrigin = new URL(gatewayUrl).origin
    } catch {
      throw new ServiceUnavailableException('Durable project preview storage returned an invalid URL.')
    }
    if (
      storedUrl.origin !== expectedOrigin ||
      storedUrl.pathname !== `/v1/projects/${encodeURIComponent(tenantId)}/hero.webp`
    ) {
      throw new ServiceUnavailableException('Durable project preview storage returned an invalid URL.')
    }
    return storedUrl.toString()
  }

  async setStoryImageUrl(tenantId: string, requestedUrl: string) {
    const tenant = await prisma.tenant.findUnique({ where: { id: tenantId } })
    if (!tenant) throw new NotFoundException('Store not found')

    const finalUrl = await this.rehostExternalImage(requestedUrl, `seltra/${tenantId}/story/${Date.now()}`)
    await this.saveStoryImageUrl(tenantId, finalUrl)
    return { url: finalUrl, source: 'provided-url' as const }
  }

  async regenerateStoryImage(tenantId: string, stylePrompt?: string) {
    const tenant = await prisma.tenant.findUnique({ where: { id: tenantId } })
    if (!tenant) throw new NotFoundException('Store not found')

    const dna = tenant.storeDNA as StoreDNA | null
    const promptPrefix = dna
      ? buildImagePromptPrefix(dna)
      : 'Professional editorial lifestyle photography, polished ecommerce brand visuals'
    const prompt = [
      promptPrefix,
      `editorial lifestyle photograph representing the brand story of ${tenant.name}`,
      tenant.businessType ?? 'general retail',
      stylePrompt,
    ].filter(Boolean).join(', ')

    const url = await generateHeroImage(prompt)
    if (!url) {
      throw new BadRequestException(
        'Could not generate a story image right now — image generation is temporarily unavailable. Try again shortly.',
      )
    }
    await this.saveStoryImageUrl(tenantId, url)
    return { url, source: 'generated' as const }
  }

  async setLogoUrl(tenantId: string, requestedUrl: string) {
    const tenant = await prisma.tenant.findUnique({ where: { id: tenantId } })
    if (!tenant) throw new NotFoundException('Store not found')

    const finalUrl = await this.rehostExternalImage(requestedUrl, `seltra/${tenantId}/logo/${Date.now()}`)
    await this.saveLogoUrl(tenantId, finalUrl)
    return { url: finalUrl, source: 'provided-url' as const }
  }

  async regenerateLogo(tenantId: string, stylePrompt?: string) {
    const tenant = await prisma.tenant.findUnique({ where: { id: tenantId } })
    if (!tenant) throw new NotFoundException('Store not found')

    const dna = tenant.storeDNA as StoreDNA | null
    const prompt = [
      'minimal vector-style logo mark, flat design, simple geometric shapes, no text, transparent-friendly solid background',
      `for a brand named ${tenant.name}`,
      dna ? buildImagePromptPrefix(dna) : '',
      stylePrompt,
    ].filter(Boolean).join(', ')
    const url = await generateProductImage(prompt)
    if (!url) {
      throw new BadRequestException('Could not generate a logo right now — image generation is temporarily unavailable. Try again shortly.')
    }
    await this.saveLogoUrl(tenantId, url)
    return { url, source: 'generated' as const }
  }

  private async saveHeroImageUrl(tenantId: string, url: string) {
    const tenant = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { canonical: true } })
    const canonical = (tenant?.canonical as Record<string, unknown> | null) ?? {}
    await prisma.tenant.update({
      where: { id: tenantId },
      data: { canonical: { ...canonical, heroImageUrl: url }, updatedAt: new Date() },
    })
    void this.tenantEvents.recordForTenant(tenantId, 'theme_updated', { source: 'hero_image_change' })
  }

  private async saveStoryImageUrl(tenantId: string, url: string) {
    const tenant = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { canonical: true } })
    const canonical = (tenant?.canonical as Record<string, unknown> | null) ?? {}
    await prisma.tenant.update({
      where: { id: tenantId },
      data: { canonical: { ...canonical, storyImageUrl: url }, updatedAt: new Date() },
    })
    void this.tenantEvents.recordForTenant(tenantId, 'theme_updated', { source: 'story_image_change' })
  }

  private async saveLogoUrl(tenantId: string, url: string) {
    const tenant = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { canonical: true } })
    const canonical = (tenant?.canonical as Record<string, unknown> | null) ?? {}
    await prisma.tenant.update({
      where: { id: tenantId },
      data: { canonical: { ...canonical, logoUrl: url }, updatedAt: new Date() },
    })
    void this.tenantEvents.recordForTenant(tenantId, 'theme_updated', { source: 'logo_change' })
  }

  // ── Product image ───────────────────────────────────────────────────────

  async regenerateProductImage(tenantId: string, productId: string, stylePrompt?: string) {
    const product = await prisma.product.findFirst({ where: { id: productId, tenantId } })
    if (!product) throw new NotFoundException('Product not found')

    const tenant = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { businessType: true, storeDNA: true } })
    const description = stylePrompt ? `${product.description ?? ''} ${stylePrompt}`.trim() : product.description ?? ''
    const dna = tenant?.storeDNA as StoreDNA | null
    const promptPrefix = dna
      ? buildImagePromptPrefix(dna)
      : 'Professional product photography, clean ecommerce studio lighting'

    const url = await generateProductImage(
      `${promptPrefix}, ${product.name}, ${description}, ${tenant?.businessType ?? 'general retail'} product photography`,
    )
    if (!url) {
      throw new BadRequestException(
        'Could not generate a product image right now — image generation is temporarily unavailable.',
      )
    }
    await this.saveProductImageUrl(productId, url)
    return { url, source: 'generated' as const, productId, productName: product.name }
  }

  async setProductImageUrl(tenantId: string, productId: string, requestedUrl: string) {
    const product = await prisma.product.findFirst({ where: { id: productId, tenantId } })
    if (!product) throw new NotFoundException('Product not found')

    const finalUrl = await this.rehostExternalImage(requestedUrl, `seltra/${tenantId}/products/${productId}`)
    await this.saveProductImageUrl(productId, finalUrl)
    return { url: finalUrl, source: 'provided-url' as const, productId, productName: product.name }
  }

  private async saveProductImageUrl(productId: string, url: string) {
    const existing = await prisma.productImage.findFirst({ where: { productId, isPrimary: true } })
    if (existing) {
      await prisma.productImage.update({ where: { id: existing.id }, data: { url } })
    } else {
      await prisma.productImage.create({ data: { productId, url, isPrimary: true } })
    }
    await prisma.productImage.deleteMany({ where: { productId, isPrimary: false } })
  }

  /** Fuzzy name lookup so chat can say "change the Signature Bundle photo" without an ID. */
  async findProductByName(tenantId: string, name: string) {
    const products = await prisma.product.findMany({ where: { tenantId }, select: { id: true, name: true } })
    const lower = name.toLowerCase().trim()
    return (
      products.find((p) => p.name.toLowerCase() === lower) ??
      products.find((p) => p.name.toLowerCase().includes(lower) || lower.includes(p.name.toLowerCase())) ??
      null
    )
  }

  /**
   * Validates a merchant-supplied URL, then re-hosts it on Cloudinary rather
   * than trusting the original host long-term. This is the fix for the
   * "upstream image response failed ... 404" bug — a dead/placeholder URL is
   * rejected here instead of being saved and failing later at render time.
   */
  private async rehostExternalImage(requestedUrl: string, publicId: string): Promise<string> {
    const validation = await validateImageUrl(requestedUrl)
    if (!validation.valid) {
      throw new BadRequestException(
        `That image link doesn't work (${validation.reason}). Send me a direct link to an image, or ask me to generate one instead.`,
      )
    }

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
    try {
      const res = await safeFetch(requestedUrl, { signal: controller.signal })
      if (!res.ok) {
        throw new BadRequestException(`Could not download that image (HTTP ${res.status}).`)
      }
      const buffer = await readLimited(res, MAX_REHOST_BYTES)
      const mimeType = res.headers.get('content-type') ?? validation.contentType ?? 'image/jpeg'
      const upload = await uploadImageBuffer(buffer.toString('base64'), mimeType, publicId)
      return upload.secure_url
    } catch (err) {
      if (err instanceof BadRequestException) throw err
      if (err instanceof UnsafeUrlError) throw new BadRequestException(`That image link cannot be used (${err.message}).`)
      const message = err instanceof Error ? err.message : String(err)
      this.logger.warn(`Re-hosting image failed for ${requestedUrl}: ${message}`)
      throw new BadRequestException('Could not fetch that image link — please try a different one.')
    } finally {
      clearTimeout(timer)
    }
  }
}
