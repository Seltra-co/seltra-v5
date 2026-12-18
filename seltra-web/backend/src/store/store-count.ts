import { Prisma } from '@prisma/client'
import { prisma } from '../db'
import { getStoreCreationError } from '../common/plan-limits'

type Db = Pick<Prisma.TransactionClient, '$queryRaw' | '$executeRaw'>

/** The modes a project can be started in. Only build starts a store; chat and plan are conversations. */
export function startsAsConversation(mode?: string | null) {
  return mode === 'chat' || mode === 'plan'
}

/**
 * How many projects count toward the plan's store limit. A project that was started as a conversation (chat or plan
 * mode) and has never had an app made in it is a chat, not a store, so asking "who are you" does not use a slot.
 * It counts again the moment an app exists for it or a build is requested in it (clearConversationOnly).
 */
export async function countStores(ownerId: string, db: Db = prisma): Promise<number> {
  const rows = await db.$queryRaw<Array<{ n: bigint }>>`
    SELECT count(*)::bigint AS n FROM "Tenant" t
    WHERE t."ownerId" = ${ownerId}
      AND NOT (
        COALESCE(t."canonical"->>'conversationOnly', 'false') = 'true'
        AND NOT EXISTS (SELECT 1 FROM "TenantApp" a WHERE a."tenantId" = t."id")
      )`
  return Number(rows[0]?.n ?? 0)
}

/** A build was requested in a project that began as a conversation: from now on it is a store. */
export async function clearConversationOnly(projectId: string, db: Db = prisma): Promise<void> {
  await db.$executeRaw`
    UPDATE "Tenant" SET "canonical" = "canonical" - 'conversationOnly'
    WHERE "id" = ${projectId} AND "canonical"->>'conversationOnly' = 'true'`
}

/**
 * Turns a conversation into a store when a build is asked for in it, unless the owner has no free slot left.
 * Returns the refusal message, or null when the project is (now) a store.
 */
export async function promoteConversation(projectId: string, ownerId: string): Promise<string | null> {
  const rows = await prisma.$queryRaw<Array<{ c: boolean }>>`
    SELECT ("canonical"->>'conversationOnly' = 'true') AS c FROM "Tenant" WHERE "id" = ${projectId}`
  if (!rows[0]?.c) return null
  const owner = await prisma.user.findUnique({ where: { id: ownerId }, select: { plan: true } })
  const error = getStoreCreationError(owner?.plan, await countStores(ownerId))
  if (error) return error
  await clearConversationOnly(projectId)
  return null
}
