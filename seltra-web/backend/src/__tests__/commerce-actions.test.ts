import { pendingRequest, idempotentUuid, looksLikeAction, openProposal, parseInvoiceLine, proposeAction, signProposal, type ActionContext, type InvoiceProposal } from '../agent/commerce-actions'

process.env.JWT_SECRET = 'test-secret'

const store = { id: 't1', name: 'Leather Co', storeUrl: 'https://leather.seltra.co', currency: 'GHS' }
const catalog = [{ name: 'Accra Tote', price: 450 }, { name: 'Osu Wallet', price: 120 }, { name: 'Jamestown Belt', price: 85.5 }]
const ctx = (over: Partial<ActionContext> = {}): ActionContext => ({ stores: [store], audience: async () => ({ email: 12, sms: 7 }), products: async () => catalog, owner: { email: 'owner@example.com', name: 'Kwame Owner' }, ...over })

describe('invoice lines', () => {
  it.each([
    ['2 leather bags at 450', { quantity: 2, description: 'leather bags', unitPrice: 450 }],
    ['3x wallet @ 120', { quantity: 3, description: 'wallet', unitPrice: 120 }],
    ['delivery at 30', { quantity: 1, description: 'delivery', unitPrice: 30 }],
    ['Tote 450', { quantity: 1, description: 'Tote', unitPrice: 450 }],
    ['- 1 belt for GHS 85.50', { quantity: 1, description: 'belt', unitPrice: 85.5 }],
  ])('%s', (text, expected) => expect(parseInvoiceLine(text)).toEqual(expected))
  it('refuses a line with no price', () => expect(parseInvoiceLine('some leather bags')).toBeNull())
})

describe('invoice requests become a proposal, never a send', () => {
  it('reads who, what and how much', async () => {
    const result = await proposeAction('Send an invoice to Ama Mensah ama@example.com for 2 leather bags at 450 and delivery at 30', ctx())
    expect(result.kind).toBe('proposal')
    if (result.kind !== 'proposal') return
    const p = result.proposal as InvoiceProposal
    expect(p).toMatchObject({ type: 'send_invoice', tenantId: 't1', customerEmail: 'ama@example.com', currency: 'GHS', total: 930 })
    expect(p.items).toEqual([{ quantity: 2, description: 'leather bags', unitPrice: 450 }, { quantity: 1, description: 'delivery', unitPrice: 30 }])
    expect(result.reply).toContain('Nothing is sent until you confirm')
  })

  it('keeps the name apart from an address that contains a plus sign', async () => {
    const result = await proposeAction('Send an invoice to Ama Mensah delivered+ama@resend.dev for 2 leather bags at 450', ctx())
    const p = result.kind === 'proposal' ? (result.proposal as InvoiceProposal) : null
    expect(p?.customerName).toBe('Ama Mensah')
    expect(p?.customerEmail).toBe('delivered+ama@resend.dev')
  })

  it('accepts items on their own lines', async () => {
    const result = await proposeAction('send an invoice to kofi@example.com\n2 x Tote @ 450\n1 x Wallet @ 120', ctx())
    expect(result.kind === 'proposal' && (result.proposal as InvoiceProposal).total).toBe(1020)
  })

  it('asks instead of guessing when something is missing or unreadable', async () => {
    expect((await proposeAction('send an invoice for 2 bags at 450', ctx())).kind).toBe('ask')
    expect((await proposeAction('send an invoice to ama@example.com', ctx())).kind).toBe('ask')
    const unreadable = await proposeAction('send an invoice to ama@example.com for some nice leather things', ctx())
    expect(unreadable.kind).toBe('ask')
  })

  it('refuses silly quantities and prices', async () => {
    expect((await proposeAction('send an invoice to a@b.co for 0 bags at 10', ctx())).kind).toBe('ask')
    expect((await proposeAction('send an invoice to a@b.co for 5 bags at 99999999', ctx())).kind).toBe('ask')
  })

  it('needs to know which store when there are several', async () => {
    const two = ctx({ stores: [store, { ...store, id: 't2', name: 'Shea House' }] })
    expect((await proposeAction('send an invoice to a@b.co for 1 tote at 10', two)).kind).toBe('ask')
    const named = await proposeAction('send an invoice from Shea House to a@b.co for 1 tote at 10', two)
    expect(named.kind === 'proposal' && named.proposal.tenantId).toBe('t2')
    const inside = await proposeAction('send an invoice to a@b.co for 1 tote at 10', { ...two, currentStoreId: 't2' })
    expect(inside.kind === 'proposal' && inside.proposal.tenantId).toBe('t2')
  })

  it('says so when there is no store', async () => {
    const result = await proposeAction('send an invoice to a@b.co for 1 tote at 10', ctx({ stores: [] }))
    expect(result.kind === 'ask' && result.reply).toContain('no store'.replace('no store', 'don’t have a store'))
  })
})

describe('customer messages', () => {
  it('uses the merchant’s own words and counts only people who opted in', async () => {
    const result = await proposeAction('Email all my customers: Black Friday is here, everything is 20% off until Sunday', ctx())
    expect(result.kind).toBe('proposal')
    if (result.kind !== 'proposal' || result.proposal.type !== 'message_customers') throw new Error('expected a message proposal')
    expect(result.proposal.channels).toEqual(['email'])
    expect(result.proposal.message).toBe('Black Friday is here, everything is 20% off until Sunday')
    expect(result.proposal.recipients).toEqual({ email: 12, sms: 7 })
    expect(result.reply).toContain('12 by email')
    expect(result.reply).toContain('agreed to marketing')
  })

  it('drops a channel nobody can be reached on instead of half-failing', async () => {
    const result = await proposeAction('message all my customers by email and sms: sale today', ctx({ audience: async () => ({ email: 4, sms: 0 }) }))
    expect(result.kind === 'proposal' && result.proposal.type === 'message_customers' && result.proposal.channels).toEqual(['email'])
    expect(result.kind === 'proposal' && result.reply).toContain('Skipping SMS')
  })

  it('can use email and SMS together', async () => {
    const result = await proposeAction('message all my customers by email and sms about Black Friday', ctx())
    expect(result.kind === 'proposal' && result.proposal.type === 'message_customers' && result.proposal.channels).toEqual(['email', 'sms'])
    expect(result.kind === 'proposal' && result.reply).toContain('12 by email and 7 by SMS')
  })

  it('drafts from the topic when no words are given, and links the store', async () => {
    const result = await proposeAction('text my customers about the new arrivals', ctx())
    expect(result.kind === 'proposal' && result.proposal.type === 'message_customers' && result.proposal.message).toContain('new arrivals')
    expect(result.kind === 'proposal' && result.proposal.type === 'message_customers' && result.proposal.message).toContain('https://leather.seltra.co')
  })

  it('asks for the words when there is no text and no topic', async () => {
    expect((await proposeAction('message all my customers', ctx())).kind).toBe('ask')
  })

  it('refuses to message when nobody has opted in', async () => {
    const result = await proposeAction('Email all my customers: sale today', ctx({ audience: async () => ({ email: 0, sms: 0 }) }))
    expect(result.kind === 'ask' && result.reply).toContain('agreed to marketing')
  })

  it('does not treat a how-to question as a request', async () => {
    expect(looksLikeAction('how do I message my customers?')).toBe(false)
    expect(looksLikeAction('what is a good invoice template')).toBe(false)
    expect((await proposeAction('how do I email my customers', ctx())).kind).toBe('none')
  })

  it('ignores ordinary conversation', async () => {
    for (const text of ['hello', 'who are you', 'what are my sales today', 'build me a store']) expect(looksLikeAction(text)).toBe(false)
  })
})

describe('the signed confirm token', () => {
  const proposal: InvoiceProposal = { type: 'send_invoice', tenantId: 't1', storeName: 'Leather Co', customerName: 'Ama', customerEmail: 'ama@example.com', currency: 'GHS', items: [{ description: 'Tote', quantity: 1, unitPrice: 450 }], total: 450 }

  it('opens for the merchant it was issued to', () => {
    const { token, id } = signProposal(proposal, 'user-1')
    expect(openProposal(token, 'user-1')).toEqual({ id, proposal })
  })
  it('does not open for anyone else', () => {
    expect(openProposal(signProposal(proposal, 'user-1').token, 'user-2')).toBeNull()
  })
  it('does not open after it expires', () => {
    const { token } = signProposal(proposal, 'user-1', Date.now() - 16 * 60_000)
    expect(openProposal(token, 'user-1')).toBeNull()
  })
  it('does not open if the proposal was edited', () => {
    const { token } = signProposal(proposal, 'user-1')
    const [body, signature] = token.split('.')
    const decoded = JSON.parse(Buffer.from(body, 'base64url').toString())
    decoded.proposal.customerEmail = 'attacker@example.com'
    const forged = `${Buffer.from(JSON.stringify(decoded)).toString('base64url')}.${signature}`
    expect(openProposal(forged, 'user-1')).toBeNull()
  })
  it('rejects junk', () => {
    for (const junk of [undefined, null, 42, '', 'a.b', 'x'.repeat(30_000), '.']) expect(openProposal(junk, 'user-1')).toBeNull()
  })
  it('derives one stable id per proposal and purpose', () => {
    expect(idempotentUuid('p1', 'invoice')).toBe(idempotentUuid('p1', 'invoice'))
    expect(idempotentUuid('p1', 'invoice')).not.toBe(idempotentUuid('p2', 'invoice'))
    expect(idempotentUuid('p1', 'message:sms')).not.toBe(idempotentUuid('p1', 'message:email'))
    expect(idempotentUuid('p1', 'invoice')).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/)
  })
})

describe('what merchants actually type (from real conversations)', () => {
  const asks = (content: string) => ({ role: 'assistant' as const, content })
  const says = (content: string) => ({ role: 'user' as const, content })

  it('"send me an invoice" goes to the merchant and asks what it is for, listing the catalog', async () => {
    const result = await proposeAction('Can you send me an invoice', ctx())
    expect(result.kind).toBe('ask')
    expect(result.kind === 'ask' && result.reply).toContain('What is the invoice for?')
    expect(result.kind === 'ask' && result.reply).toContain('Accra Tote (GHS 450)')
  })

  it('"on a sample product" uses a real product and its real price, and says so', async () => {
    const result = await proposeAction('Send an invoice to williamofosu677@gmail.com on a sample product', ctx())
    expect(result.kind).toBe('proposal')
    if (result.kind !== 'proposal') return
    const p = result.proposal as InvoiceProposal
    expect(p.items).toEqual([{ description: 'Accra Tote', quantity: 1, unitPrice: 450 }])
    expect(result.reply).toContain('as the sample')
    expect(result.reply).toContain('Cancel if that isn’t what you meant')
  })

  it('continues the request when the merchant answers our question, and "him" is the earlier address', async () => {
    const history = [says('Send an invoice to kofi@example.com'), asks('What is the invoice for? Your products: Accra Tote (GHS 450)')]
    const result = await proposeAction('See my store and send him the products example', ctx(), history)
    expect(result.kind).toBe('proposal')
    if (result.kind !== 'proposal') return
    const p = result.proposal as InvoiceProposal
    expect(p.customerEmail).toBe('kofi@example.com')
    expect(p.items.map((i) => i.description)).toEqual(['Accra Tote', 'Osu Wallet', 'Jamestown Belt'])
  })

  it('naming the store ("from Like Nike Project") is not read as an item', async () => {
    const two = ctx({ stores: [{ ...store, id: 't9', name: 'Like Nike Project' }, store] })
    for (const text of ['send an invoice from Like Nike Project to delivered+x@resend.dev on a sample product', 'send an invoice to a@b.co for 2 Accra Tote from Like Nike Project', 'Send an invoice to a@b.co at Like Nike Project for Osu Wallet']) {
      const result = await proposeAction(text, two)
      expect(result.kind).toBe('proposal')
      expect(result.kind === 'proposal' && result.proposal.tenantId).toBe('t9')
    }
  })

  it('a product whose name ends in a number is not read as a quantity or a price', async () => {
    const shoes = ctx({ products: async () => [{ name: 'Air Stride 2', price: 950 }, { name: 'Osu Wallet', price: 120 }] })
    const read = async (text: string) => { const r = await proposeAction(text, shoes); return r.kind === 'proposal' && r.proposal.type === 'send_invoice' ? r.proposal.items : null }
    expect(await read('send an invoice to a@b.co for 2 Air Stride 2')).toEqual([{ description: 'Air Stride 2', quantity: 2, unitPrice: 950 }])
    expect(await read('send an invoice to a@b.co for Air Stride 2')).toEqual([{ description: 'Air Stride 2', quantity: 1, unitPrice: 950 }])
    expect(await read('send an invoice to a@b.co for 3 x Air Stride 2 at 900')).toEqual([{ description: 'Air Stride 2', quantity: 3, unitPrice: 900 }])
    expect(await read('send an invoice to a@b.co for Air Stride 2 x 4')).toEqual([{ description: 'Air Stride 2', quantity: 4, unitPrice: 950 }])
    expect(await read('send an invoice to a@b.co for 2 Osu Wallet')).toEqual([{ description: 'Osu Wallet', quantity: 2, unitPrice: 120 }])
  })

  it('takes a product named from the catalog, with its quantity and its own price', async () => {
    const result = await proposeAction('send an invoice to a@b.co for 2 Accra Tote and 1 osu wallet', ctx())
    const p = result.kind === 'proposal' ? (result.proposal as InvoiceProposal) : null
    expect(p?.items).toEqual([{ description: 'Accra Tote', quantity: 2, unitPrice: 450 }, { description: 'Osu Wallet', quantity: 1, unitPrice: 120 }])
    expect(p?.total).toBe(1020)
  })

  it('a price the merchant types beats the catalog price', async () => {
    const result = await proposeAction('send an invoice to a@b.co for Accra Tote at 400', ctx())
    expect(result.kind === 'proposal' && (result.proposal as InvoiceProposal).items[0].unitPrice).toBe(400)
  })

  it('an item that is not in the catalog and has no price gets a question that lists the catalog', async () => {
    const result = await proposeAction('send an invoice to a@b.co for a golden crown', ctx())
    expect(result.kind === 'ask' && result.reply).toContain('Which product(s)?')
    expect(result.kind === 'ask' && result.reply).toContain('Osu Wallet')
  })

  it('remembers the address across several answers', async () => {
    const first = await proposeAction('send an invoice to ama@example.com', ctx())
    expect(first.kind === 'ask' && first.reply).toContain('What is the invoice for?')
    const history = [says('send an invoice to ama@example.com'), asks((first as { reply: string }).reply)]
    const second = await proposeAction('2 Osu Wallet', ctx(), history)
    expect(second.kind === 'proposal' && (second.proposal as InvoiceProposal).customerEmail).toBe('ama@example.com')
  })

  it('"cancel" or "never mind" stops the request politely', async () => {
    const history = [says('send an invoice to ama@example.com'), asks('What is the invoice for?')]
    const result = await proposeAction('never mind', ctx(), history)
    expect(result.kind === 'ask' && result.reply).toContain('won’t send anything')
  })

  it('a different question while a request is open is answered, not swallowed', async () => {
    const history = [says('send an invoice to ama@example.com'), asks('What is the invoice for?')]
    expect((await proposeAction('how much did I make today', ctx(), history)).kind).toBe('none')
    expect((await proposeAction('what is a good return policy?', ctx(), history)).kind).toBe('none')
  })

  it('the words for a customer message continue the request', async () => {
    const history = [says('message all my customers'), asks('What should the message say? Write it after a colon')]
    expect(pendingRequest(history)?.kind).toBe('message')
    const result = await proposeAction('Black Friday is here, everything is 20% off', ctx(), history)
    expect(result.kind === 'proposal' && result.proposal.type === 'message_customers' && result.proposal.message).toBe('Black Friday is here, everything is 20% off')
  })

  it('a stale ask from long ago is not continued', () => {
    expect(pendingRequest([says('hello'), asks('Hi!')])).toBeNull()
    expect(pendingRequest([says('send an invoice to a@b.co'), asks('What is the invoice for?'), says('2 Osu Wallet'), asks('Ready to email an invoice')])).toBeNull()
  })
})
