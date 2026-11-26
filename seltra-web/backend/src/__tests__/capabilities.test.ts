import { classifyCapabilities, connectorsFor, isSafeToProvision, needsProjectDatabase, normalizeCapabilities, resolveCapabilities } from '../project-services/capabilities'

describe('classifyCapabilities', () => {
  it.each([
    'A landing page for my yoga studio with our class schedule and a gallery',
    'Portfolio website for a photographer',
    'Coming soon page for our bakery',
  ])('keeps a marketing site static: %s', (prompt) => {
    const c = classifyCapabilities(prompt)
    expect(c.applicationType).toBe('static')
    expect(needsProjectDatabase(c)).toBe(false)
    expect(c.authentication.required).toBe(false)
    expect(isSafeToProvision(c, true)).toBe(false)
  })

  it('treats a contact/waitlist form that must be saved as dynamic without accounts', () => {
    const c = classifyCapabilities('Website for my consultancy with a contact form whose submissions I can review later')
    expect(c.applicationType).toBe('dynamic')
    expect(c.data.required).toBe(true)
    expect(c.authentication.required).toBe(false)
    expect(c.data.persistence).toBe('project_database')
  })

  it('treats user accounts as an authenticated app that also needs persistence', () => {
    const c = classifyCapabilities('A habit tracker where users sign up, log in and see their own entries')
    expect(c.authentication.required).toBe(true)
    expect(c.data.persistence).toBe('project_database')
    expect(['authenticated', 'full_stack']).toContain(c.applicationType)
  })

  it('commerce does not imply authentication or a project database', () => {
    const c = classifyCapabilities('An online shop selling handmade candles with a cart and checkout')
    expect(c.applicationType).toBe('commerce')
    expect(c.commerce).toMatchObject({ required: true, catalog: true, orders: true })
    expect(c.authentication.required).toBe(false)
    expect(needsProjectDatabase(c)).toBe(false)
  })

  it('commerce with customer accounts needs auth and storage', () => {
    const c = classifyCapabilities('An online store where customers create accounts and log in to see their order history')
    expect(c.commerce.required).toBe(true)
    expect(c.authentication.required).toBe(true)
    expect(c.commerce.customerAccounts).toBe(true)
    expect(needsProjectDatabase(c)).toBe(true)
  })

  it('honours explicit negations', () => {
    const c = classifyCapabilities('A booking-style app with no login and without a database, just a demo UI')
    expect(c.authentication.required).toBe(false)
    expect(needsProjectDatabase(c)).toBe(false)
  })

  it('asks instead of silently provisioning on weak signals', () => {
    const c = classifyCapabilities('Build me a team dashboard app to manage our work')
    expect(c.confidence).toBe('low')
    expect(c.clarification).toBeTruthy()
    expect(isSafeToProvision(c, false)).toBe(false)
    expect(isSafeToProvision(c, true)).toBe(true)
  })

  it('detects marketplaces and file uploads', () => {
    expect(classifyCapabilities('A marketplace connecting local vendors and buyers').applicationType).toBe('marketplace')
    const files = classifyCapabilities('A client portal where clients log in and upload documents')
    expect(files.storage.fileStorageRequired).toBe(true)
    expect(files.authentication.required).toBe(true)
  })
})

describe('normalizeCapabilities', () => {
  it('forces a contradictory static declaration to a consistent type', () => {
    const c = normalizeCapabilities({ applicationType: 'static', authentication: { required: true } })
    expect(c.applicationType).toBe('authenticated')
    expect(c.authentication.methods).toEqual(['email_password'])
    expect(c.data.persistence).toBe('project_database')
  })

  it('never throws on hostile input and defaults to static', () => {
    for (const input of [null, undefined, 42, 'x', [], { applicationType: 'nope', data: 7 }]) {
      expect(normalizeCapabilities(input).applicationType).toBe('static')
    }
  })

  it('fails closed on collection access and rejects unsafe names', () => {
    const c = normalizeCapabilities({
      data: { required: true, collections: [
        { name: 'Orders; DROP TABLE', access: 'public_read' },
        { name: 'notes', access: 'everyone' },
        { name: 'leads', access: 'public_create', fields: { email: 'string', 'bad key': 'string', age: 'weird' } },
        { name: 'leads', access: 'admin' },
      ] },
    })
    expect(c.data.collections).toEqual([
      { name: 'notes', access: 'owner' },
      { name: 'leads', access: 'public_create', fields: { email: 'string' } },
    ])
  })
})

describe('resolveCapabilities', () => {
  it('does not let an under-declaring planner drop an explicit login requirement', () => {
    const c = resolveCapabilities('Members sign up and log in to book classes', { applicationType: 'static' })
    expect(c.authentication.required).toBe(true)
  })
  it('keeps a planner-declared static site static when the prompt agrees', () => {
    expect(resolveCapabilities('Portfolio website', { applicationType: 'static' }).applicationType).toBe('static')
  })
})

describe('connectorsFor', () => {
  it('lists only the tools the app actually uses', () => {
    expect(connectorsFor(classifyCapabilities('Portfolio website'))).toEqual([])
    const ids = connectorsFor(classifyCapabilities('An online store where customers log in; send order confirmation emails')).map((c) => c.id)
    expect(ids).toEqual(expect.arrayContaining(['neon', 'seltra-auth', 'moolre', 'resend']))
  })
})
