import { prisma } from '../db'

export async function billingAudit(entry: {
  actorId?: string | null
  targetId?: string | null
  action: string
  before?: unknown
  after?: unknown
  reason?: string
  requestId?: string
}) {
  try {
    await prisma.billingAuditLog.create({
      data: {
        actorId: entry.actorId ?? null,
        targetId: entry.targetId ?? null,
        action: entry.action,
        before: (entry.before ?? undefined) as never,
        after: (entry.after ?? undefined) as never,
        reason: entry.reason,
        requestId: entry.requestId,
      },
    })
  } catch (error) {
    console.error(JSON.stringify({ level: 'error', event: 'billing_audit_failed', action: entry.action, message: error instanceof Error ? error.message : String(error) }))
  }
}

export function logBilling(event: string, fields: Record<string, unknown> = {}) {
  console.info(JSON.stringify({ level: 'info', event, timestamp: new Date().toISOString(), ...fields }))
}
