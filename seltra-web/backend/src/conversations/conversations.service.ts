//seltra/backend/src/conversations/conversations.service.ts
import { Injectable, UnauthorizedException, Logger, NotFoundException } from '@nestjs/common'
import { JwtService } from '@nestjs/jwt'
import { randomUUID } from 'crypto'
import { prisma } from '../db'

type ConversationRow = {
  id: string
  title: string
  user_id: string
  store_id: string | null
  created_at: Date
  updated_at: Date
}

export type MessageMode = 'build' | 'plan' | 'chat'

type MessageRow = {
  id: string
  conversation_id: string
  user_id: string
  role: 'user' | 'assistant'
  content: string
  mode: MessageMode | null
  created_at: Date
}

@Injectable()
export class ConversationsService {
  constructor(private readonly jwtService: JwtService) {}
    private readonly logger = new Logger(ConversationsService.name)

  private ready?: Promise<void>

  private ensureTables() {
    this.ready ??= (async () => {
      await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "Conversation" (
        "id" TEXT PRIMARY KEY,
        "title" TEXT NOT NULL,
        "user_id" TEXT NOT NULL,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now()
      );
    `)
      await prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS "Message" (
        "id" TEXT PRIMARY KEY,
        "conversation_id" TEXT NOT NULL REFERENCES "Conversation"("id") ON DELETE CASCADE,
        "user_id" TEXT NOT NULL,
        "role" TEXT NOT NULL,
        "content" TEXT NOT NULL,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now()
      );
    `)
      await prisma.$executeRawUnsafe(
        `CREATE INDEX IF NOT EXISTS "Conversation_user_updated_idx" ON "Conversation" ("user_id", "updated_at" DESC)`,
      )
      await prisma.$executeRawUnsafe(
        `CREATE INDEX IF NOT EXISTS "Message_conversation_created_idx" ON "Message" ("conversation_id", "created_at" ASC)`,
      )
      // Also added by migration 20261211120000; repeated here for databases this service created itself.
      await prisma.$executeRawUnsafe(`ALTER TABLE "Conversation" ADD COLUMN IF NOT EXISTS "store_id" TEXT`)
      await prisma.$executeRawUnsafe(`ALTER TABLE "Message" ADD COLUMN IF NOT EXISTS "mode" TEXT`)
    })()
    return this.ready
  }

  /** The caller's conversations, newest first; with storeId, only that store's (the latest is where the merchant left off). */
  async list(authorization?: string, order?: string, storeId?: string, limit?: number) {
    await this.ensureTables()
    const userId = await this.userId(authorization)
    const direction = order?.toLowerCase().includes(':asc') ? 'ASC' : 'DESC'
    const take = Number.isSafeInteger(limit) && limit! > 0 ? Math.min(limit!, 500) : 500
    if (storeId) {
      return prisma.$queryRawUnsafe<ConversationRow[]>(
        `SELECT id, title, user_id, store_id, created_at, updated_at
         FROM "Conversation"
         WHERE user_id = $1 AND store_id = $2
         ORDER BY updated_at ${direction}
         LIMIT ${take}`,
        userId,
        storeId,
      )
    }
    return prisma.$queryRawUnsafe<ConversationRow[]>(
      `SELECT id, title, user_id, store_id, created_at, updated_at
       FROM "Conversation"
       WHERE user_id = $1
       ORDER BY updated_at ${direction}
       LIMIT ${take}`,
      userId,
    )
  }

  async create(title: string, authorization?: string, storeId?: string) {
    await this.ensureTables()
    const userId = await this.userId(authorization)
    const store = storeId ? await this.ownedStore(storeId, userId) : null
    const rows = await prisma.$queryRawUnsafe<ConversationRow[]>(
      `INSERT INTO "Conversation" (id, title, user_id, store_id)
       VALUES ($1, $2, $3, $4)
       RETURNING id, title, user_id, store_id, created_at, updated_at`,
      randomUUID(),
      title?.trim() || 'New conversation',
      userId,
      store,
    )
    return rows[0]
  }

  /** Links an older conversation (made before conversations knew their store) to the store it is used with. */
  async linkStore(conversationId: string, storeId: string, authorization?: string) {
    await this.ensureTables()
    const userId = await this.userId(authorization)
    const store = await this.ownedStore(storeId, userId)
    const rows = await prisma.$queryRawUnsafe<ConversationRow[]>(
      `UPDATE "Conversation" SET store_id = $3
       WHERE id = $1 AND user_id = $2 AND (store_id IS NULL OR store_id = $3)
       RETURNING id, title, user_id, store_id, created_at, updated_at`,
      conversationId,
      userId,
      store,
    )
    if (!rows[0]) throw new NotFoundException('Conversation not found')
    return rows[0]
  }

  async messages(conversationId: string, authorization?: string) {
    await this.ensureTables()
    const userId = await this.userId(authorization)
    return prisma.$queryRawUnsafe<MessageRow[]>(
      `SELECT m.id, m.conversation_id, m.user_id, m.role, m.content, m.mode, m.created_at
       FROM "Message" m
       JOIN "Conversation" c ON c.id = m.conversation_id
       WHERE m.conversation_id = $1 AND c.user_id = $2
       ORDER BY m.created_at ASC`,
      conversationId,
      userId,
    )
  }

  async delete(conversationId: string, authorization?: string) {
    await this.ensureTables()
    const userId = await this.userId(authorization)
    const rows = await prisma.$queryRawUnsafe<Array<{ id: string }>>(
      `DELETE FROM "Conversation"
       WHERE id = $1 AND user_id = $2
       RETURNING id`,
      conversationId,
      userId,
    )
    return { success: rows.length > 0 }
  }

async createMessage(
  conversationId: string,
  body: { role: 'user' | 'assistant'; content: string; mode?: MessageMode },
  authorization?: string,
) {
  await this.ensureTables()
  const userId = await this.userId(authorization)

  // Guard: verify the conversation exists before inserting the message
  const convExists = await prisma.$queryRawUnsafe<Array<{ id: string }>>(
    `SELECT id FROM "Conversation" WHERE id = $1 AND user_id = $2 LIMIT 1`,
    conversationId,
    userId,
  )
  if (!convExists || convExists.length === 0) {
    this.logger.warn?.(`[Conversations] Skipping message — conversation ${conversationId} not found`)
    // Return a no-op row rather than throwing, so the frontend doesn't error
    return null
  }

  const rows = await prisma.$queryRawUnsafe<MessageRow[]>(
    `INSERT INTO "Message" (id, conversation_id, user_id, role, content, mode)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING id, conversation_id, user_id, role, content, mode, created_at`,
    randomUUID(),
    conversationId,
    userId,
    body.role,
    body.content,
    body.mode ?? null,
  )
  await prisma.$executeRawUnsafe(
    `UPDATE "Conversation" SET updated_at = now() WHERE id = $1`,
    conversationId,
  )
  return rows[0]
}

  private async ownedStore(storeId: string, userId: string) {
    const store = await prisma.tenant.findFirst({ where: { id: storeId, ownerId: userId }, select: { id: true } })
    if (!store) throw new NotFoundException('Store not found')
    return store.id
  }

  private async userId(authorization?: string) {
    const token = authorization?.replace(/^Bearer\s+/i, '')
    if (token) {
      try {
        const payload = await this.jwtService.verifyAsync<{ sub: string }>(token, {
          secret: process.env.JWT_SECRET || 'change-me',
        })
        return payload.sub
      } catch {
        throw new UnauthorizedException('Invalid bearer token')
      }
    }
    throw new UnauthorizedException('Missing bearer token')
  }
}
