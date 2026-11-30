import { getStoreCreationError } from '../common/plan-limits'

describe('planLimits', () => {
  it('blocks a free-tier merchant from creating a second store', () => {
    expect(getStoreCreationError('free', 1)).toContain('Free tier allows 1 store')
  })

  it('allows premium merchants to stay within their store quota', () => {
    expect(getStoreCreationError('premium', 2)).toBeNull()
    expect(getStoreCreationError('premium', 3)).toContain('Premium allows up to 3 stores')
  })
})

describe('planLimits plan aliases', () => {
  it('treats "pro" the same as "premium" (three projects) and everything else as free', async () => {
    const { planLimits } = await import('../common/plan-limits')
    expect(planLimits('pro').maxStores).toBe(3)
    expect(planLimits('premium').maxStores).toBe(3)
    expect(planLimits('free').maxStores).toBe(1)
    expect(planLimits(undefined).maxStores).toBe(1)
    expect(getStoreCreationError('pro', 2)).toBeNull()
    expect(getStoreCreationError('pro', 3)).toContain('Premium allows up to 3 stores')
  })
})
