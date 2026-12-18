import { countStores, startsAsConversation } from '../store/store-count'

describe('store count', () => {
  it('treats chat and plan as conversations, build as a store', () => {
    expect(startsAsConversation('chat')).toBe(true)
    expect(startsAsConversation('plan')).toBe(true)
    expect(startsAsConversation('build')).toBe(false)
    expect(startsAsConversation(undefined)).toBe(false)
  })

  it('counts only projects that are not empty conversations', async () => {
    const db = { $queryRaw: jest.fn().mockResolvedValue([{ n: BigInt(2) }]), $executeRaw: jest.fn() }
    await expect(countStores('owner-1', db as never)).resolves.toBe(2)
    const sql = (db.$queryRaw.mock.calls[0][0] as readonly string[]).join('?')
    expect(sql).toContain("conversationOnly")
    expect(sql).not.toContain('TenantApp')
    expect(db.$queryRaw.mock.calls[0][1]).toBe('owner-1')
  })
})
