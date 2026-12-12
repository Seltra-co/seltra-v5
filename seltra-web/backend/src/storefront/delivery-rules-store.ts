//seltra-web/backend/src/storefront/delivery-rules-store.ts
// The delivery rules in force for a store right now: whatever the merchant decided most recently, whether that was in
// Settings or in what they told the agent while building or changing the store.
import { prisma } from '../db'
import { deliveryRulesFromMessages, type DeliveryRules } from './delivery-rules'

/** Same prices, whatever order the database returns the keys in and whenever they were written. */
const fingerprint = (rules: DeliveryRules | null | undefined) => JSON.stringify(rules ?? null, (key, value) =>
  key === 'updatedAt' ? undefined
    : value && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)))
      : value)

export async function currentDeliveryRules(tenant: { id: string; deliveryRules?: unknown }): Promise<DeliveryRules | null> {
  const stored = tenant.deliveryRules
  const saved = stored && typeof stored === 'object' ? (stored as DeliveryRules) : null
  // A Settings edit holds until the merchant says something newer in chat.
  const after = saved?.source === 'merchant' && saved.updatedAt ? new Date(saved.updatedAt) : null
  if (saved?.source === 'merchant' && !after) return saved
  try {
    const conversations = await prisma.conversation.findMany({ where: { storeId: tenant.id }, select: { id: true }, take: 20 })
    if (!conversations.length) return saved
    const messages = await prisma.message.findMany({
      where: { conversationId: { in: conversations.map((c) => c.id) }, role: 'user', ...(after ? { createdAt: { gt: after } } : {}) },
      orderBy: { createdAt: 'desc' },
      take: 40,
      select: { content: true },
    })
    const derived = deliveryRulesFromMessages(messages.map((m) => m.content))
    if (!derived) return saved
    if (fingerprint(derived) === fingerprint(saved)) return saved
    const next = { ...derived, updatedAt: new Date().toISOString() }
    await prisma.tenant.update({ where: { id: tenant.id }, data: { deliveryRules: next as unknown as object } }).catch(() => null)
    return next
  } catch {
    // Reading the merchant's chat must never block a checkout: fall back to whatever was saved.
    return saved
  }
}
