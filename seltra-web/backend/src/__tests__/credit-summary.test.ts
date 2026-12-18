import { creditSummary } from '../common/credit-plan'

describe('credit summary', () => {
  const account = { plan: 'free', windowAllowance: 1000, balance: 989 }

  it('used and left add up to the allowance when nothing is held', () => {
    const s = creditSummary(account, undefined, 11, 0)
    expect(s.used).toBe(0.1)
    expect(s.left).toBe(4.9)
    expect(Math.round((s.used + s.left) * 10) / 10).toBe(s.limit)
  })

  it('credits set aside for a running build still count as left', () => {
    const s = creditSummary({ ...account, balance: 148 }, undefined, 11, 841)
    expect(s.balance).toBe(0.7)
    expect(s.held).toBe(4.2)
    expect(s.left).toBe(4.9)
  })
})
