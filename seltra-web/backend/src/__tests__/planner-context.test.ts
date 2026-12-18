import { contextBlock, isCommercePrompt, isVaguePrompt, paymentsQuestion, planningRules, withRegionalQuestions } from '../ai/agents/planner-context'

const q = (id: string, question: string, options?: string[]) => ({ id, question, why: 'because', options })
const ghana = { country: 'Ghana', city: 'Kumasi', region: 'Africa', businessType: 'Fashion' }

describe('planner context', () => {
  it('names Moolre and the 2% for a Ghana merchant, and never Stripe or PayPal', () => {
    const p = paymentsQuestion(ghana)
    expect(p.id).toBe('payments')
    expect(p.question).toMatch(/Moolre/)
    expect(p.question).toMatch(/2%/)
    expect(JSON.stringify(p)).not.toMatch(/stripe|paypal/i)
  })

  it('does not promise payments that are not live outside Ghana', () => {
    const p = paymentsQuestion({ country: 'Kenya' })
    expect(p.question).toMatch(/being rolled out to Kenya/)
    expect(p.options!.join(' ')).toMatch(/delivery|transfer/i)
  })

  it('drops questions that ask about payment providers and adds the Seltra payment question last', () => {
    const out = withRegionalQuestions([q('a', 'Who buys?'), q('b', 'Do you want Stripe or PayPal?'), q('c', 'Which payment gateway should we use?'), q('d', 'Photos?')], 'a fashion store in Kumasi', ghana)
    expect(out.map((x) => x.id)).toEqual(['a', 'd', 'payments'])
    expect(out.length).toBeLessThanOrEqual(4)
  })

  it('drops the model\'s own payment question so the merchant is asked once', () => {
    const out = withRegionalQuestions([q('city', 'Which city?'), q('payment', 'Which local payment methods will customers use?', ['Mobile money']), q('x', 'How will customers pay you?')], 'a bakery', ghana)
    expect(out.map((x) => x.id)).toEqual(['city', 'payments'])
  })

  it('keeps four questions at most and the payment question when the model wrote many', () => {
    const many = ['a', 'b', 'c', 'd'].map((id) => q(id, `Question ${id}?`))
    const out = withRegionalQuestions(many, 'a bakery that sells cakes', ghana)
    expect(out).toHaveLength(4)
    expect(out[3].id).toBe('payments')
  })

  it('adds no payment question to a portfolio or a game', () => {
    expect(isCommercePrompt('a portfolio for a photographer')).toBe(false)
    expect(withRegionalQuestions([q('a', 'Which style?')], 'portfolio for a photographer', ghana).map((x) => x.id)).toEqual(['a'])
    expect(isCommercePrompt('a game where you catch fruit')).toBe(false)
  })

  it('finds a vague prompt and asks the planner to enhance it from the profile', () => {
    expect(isVaguePrompt('create me an app for my business')).toBe(true)
    expect(isVaguePrompt('Build an online store for my handmade shea butter and soaps, sold in Accra and delivered nationwide with mobile money checkout')).toBe(false)
    expect(planningRules(ghana, 'make me an app')).toMatch(/enhancedBrief/)
    expect(planningRules(ghana, 'Build an online store for my handmade shea butter and soaps, sold in Accra and delivered nationwide with mobile money checkout')).not.toMatch(/enhancedBrief/)
  })

  it('shows the planner only what the merchant gave at signup', () => {
    const block = contextBlock({ ...ghana, storeName: 'Kente & Co', name: 'Private Person' })
    expect(block).toMatch(/Kumasi, Ghana, Africa/)
    expect(block).toMatch(/Kente & Co/)
    expect(block).not.toMatch(/Private Person/)
    expect(contextBlock(null)).toBe('')
  })
})
