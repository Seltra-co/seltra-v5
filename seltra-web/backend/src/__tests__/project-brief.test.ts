import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common'

// In-memory project_briefs. Every call yields, so concurrent writers really interleave;
// $transaction runs one at a time, like the per-app advisory lock.
type Row = { tenantAppId: string; version: number; status: string; content: unknown; createdBy: string; approvedAt: Date | null; approvedBy: string | null; createdAt: Date }
const rows: Row[] = []
let lockTail: Promise<unknown> = Promise.resolve()
const tick = () => new Promise((resolve) => setImmediate(resolve))
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v), (k, val) => (k === 'approvedAt' || k === 'createdAt') && val ? new Date(val) : val)

const briefApi = {
  findFirst: async ({ where }: { where: { tenantAppId: string; version?: number } }) => {
    await tick()
    const found = rows.filter((r) => r.tenantAppId === where.tenantAppId && (where.version === undefined || r.version === where.version)).sort((a, b) => b.version - a.version)[0]
    return found ? clone(found) : null
  },
  create: async ({ data }: { data: Omit<Row, 'approvedAt' | 'approvedBy' | 'createdAt'> }) => {
    await tick()
    if (rows.some((r) => r.tenantAppId === data.tenantAppId && r.version === data.version)) {
      const { Prisma } = jest.requireActual('@prisma/client')
      throw new Prisma.PrismaClientKnownRequestError('unique', { code: 'P2002', clientVersion: 'test' })
    }
    const row: Row = { approvedAt: null, approvedBy: null, createdAt: new Date(), ...clone(data) }
    rows.push(row)
    return clone(row)
  },
  updateMany: async ({ where, data }: { where: { tenantAppId: string; version?: number; status?: string }; data: Partial<Row> }) => {
    await tick()
    const hit = rows.filter((r) => r.tenantAppId === where.tenantAppId && (where.version === undefined || r.version === where.version) && (where.status === undefined || r.status === where.status))
    hit.forEach((r) => Object.assign(r, data))
    return { count: hit.length }
  },
}
const tx = { projectBrief: briefApi, $executeRaw: async () => 1 }

jest.mock('../db', () => ({
  prisma: {
    projectBrief: briefApi,
    $transaction: (work: (t: unknown) => Promise<unknown>) => {
      const run = lockTail.then(() => work(tx))
      lockTail = run.catch(() => undefined)
      return run
    },
  },
}))

import { ProjectBriefService, parseRepoCopy, repoCopy } from '../project-brief/project-brief.service'
import { applyPatch, emptyBrief, validateBrief, type DesignDirection } from '../project-brief/brief.schema'

const APP = 'app-1'
const service = new ProjectBriefService()

const direction = (id: string, over: Partial<DesignDirection> = {}): DesignDirection => ({
  id, version: 1, name: `Direction ${id}`, rationale: 'Large photography sells the craft.', layout: 'Full-bleed hero, category strip, 3-column grid',
  navigation: 'Top bar: Shop, Story, Cart', palette: { background: '#FFFFFF', surface: '#F5F1EA', text: '#1A1A1A', primary: '#8A3B12', accent: '#E0B04B' },
  typography: { display: 'Fraunces', body: 'Inter' }, density: 'airy', imagery: 'full-bleed photo',
  sections: [{ kind: 'hero-editorial' }, { kind: 'product-grid' }, { kind: 'footer' }], ...over,
})

async function expectCode(promise: Promise<unknown>, type: new (...args: never[]) => Error, code: string) {
  const error = await promise.then(() => undefined, (e: unknown) => e)
  expect(error).toBeInstanceOf(type)
  expect((error as { getResponse: () => { code: string } }).getResponse().code).toBe(code)
  return error as { getResponse: () => Record<string, unknown> }
}

beforeEach(() => { rows.length = 0 })

describe('Project Brief versions', () => {
  it('creates version 1 from base 0 and appends one version per change', async () => {
    const v1 = await service.patch(APP, { baseVersion: 0, patch: { requirements: [{ id: 'r1', text: 'Sell kente scarves', agreed: true }] }, by: 'seltra', origin: { mode: 'plan', request: 'A kente shop' } })
    expect(v1).toMatchObject({ version: 1, status: 'draft', updatedBy: 'seltra', origin: { mode: 'plan', request: 'A kente shop' } })
    const v2 = await service.patch(APP, { baseVersion: 1, patch: { constraints: ['Mobile first'] }, by: 'merchant' })
    expect(v2).toMatchObject({ version: 2, updatedBy: 'merchant', constraints: ['Mobile first'], requirements: [{ id: 'r1' }] })
    expect(rows.map((r) => r.version)).toEqual([1, 2])
    // Append-only: version 1's content is untouched.
    expect((await service.get(APP, 1))!.constraints).toEqual([])
  })

  it('does not create a version when nothing changed', async () => {
    await service.patch(APP, { baseVersion: 0, patch: { constraints: ['A'] }, by: 'seltra' })
    const again = await service.patch(APP, { baseVersion: 1, patch: { constraints: ['A'] }, by: 'seltra' })
    expect(again.version).toBe(1)
    expect(rows).toHaveLength(1)
  })

  it('refuses a stale base version with BRIEF_CONFLICT and the latest version', async () => {
    await service.patch(APP, { baseVersion: 0, patch: { constraints: ['A'] }, by: 'seltra' })
    await service.patch(APP, { baseVersion: 1, patch: { constraints: ['B'] }, by: 'merchant' })
    const error = await expectCode(service.patch(APP, { baseVersion: 1, patch: { constraints: ['C'] }, by: 'seltra' }), ConflictException, 'BRIEF_CONFLICT')
    expect(error.getResponse().latestVersion).toBe(2)
    expect((await service.get(APP))!.constraints).toEqual(['B'])
  })

  it('lets exactly one of two concurrent writers on the same base win', async () => {
    await service.patch(APP, { baseVersion: 0, patch: { constraints: ['A'] }, by: 'seltra' })
    const results = await Promise.allSettled([
      service.patch(APP, { baseVersion: 1, patch: { constraints: ['merchant edit'] }, by: 'merchant' }),
      service.patch(APP, { baseVersion: 1, patch: { constraints: ['seltra edit'] }, by: 'seltra' }),
    ])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1)
    expect(rows.map((r) => r.version)).toEqual([1, 2])
  })

  it('maps a unique-index collision (lock bypassed) to BRIEF_CONFLICT', async () => {
    rows.push({ tenantAppId: APP, version: 1, status: 'draft', content: emptyBrief(), createdBy: 'seltra', approvedAt: null, approvedBy: null, createdAt: new Date() })
    const original = briefApi.findFirst
    briefApi.findFirst = async () => null // a racing reader that did not see version 1
    try {
      await expectCode(service.patch(APP, { baseVersion: 0, patch: { constraints: ['x'] }, by: 'seltra' }), ConflictException, 'BRIEF_CONFLICT')
    } finally {
      briefApi.findFirst = original
    }
  })

  it('refuses invalid content and unknown fields with BRIEF_INVALID', async () => {
    await expectCode(service.patch(APP, { baseVersion: 0, patch: { version: 9 }, by: 'seltra' }), BadRequestException, 'BRIEF_INVALID')
    await expectCode(service.patch(APP, { baseVersion: 0, patch: { directions: [direction('a', { palette: { background: 'red' } as never })] }, by: 'seltra' }), BadRequestException, 'BRIEF_INVALID')
    await expectCode(service.patch(APP, { baseVersion: 0, patch: { directions: [direction('a', { typography: { display: 'Comic Sans', body: 'Inter' } as never })] }, by: 'seltra' }), BadRequestException, 'BRIEF_INVALID')
    expect(rows).toHaveLength(0)
  })
})

describe('Choosing and approving', () => {
  async function withDirections() {
    await service.patch(APP, { baseVersion: 0, patch: { directions: [direction('a'), direction('b', { name: 'Bold', density: 'compact' })] }, by: 'seltra' })
  }

  it('choose-direction records the selection as a new version and refuses unknown ids', async () => {
    await withDirections()
    const chosen = await service.chooseDirection(APP, { baseVersion: 1, directionId: 'b', by: 'merchant' })
    expect(chosen).toMatchObject({ version: 2, selectedDirectionId: 'b' })
    await expectCode(service.chooseDirection(APP, { baseVersion: 2, directionId: 'zz', by: 'merchant' }), BadRequestException, 'BRIEF_INVALID')
  })

  it('needs a chosen direction before approval when directions exist', async () => {
    await withDirections()
    await expectCode(service.approve(APP, { version: 1, by: 'user-1' }), BadRequestException, 'BRIEF_DIRECTION_REQUIRED')
  })

  it('approves only the exact latest version, and is idempotent for it', async () => {
    await withDirections()
    await service.chooseDirection(APP, { baseVersion: 1, directionId: 'a', by: 'merchant' })
    const error = await expectCode(service.approve(APP, { version: 1, by: 'user-1' }), ConflictException, 'BRIEF_STALE')
    expect(error.getResponse().message).toBe('The plan changed. Review the current version.')
    const approved = await service.approve(APP, { version: 2, by: 'user-1' })
    expect(approved).toMatchObject({ version: 2, status: 'approved', approved: { version: 2, by: 'user-1' } })
    const again = await service.approve(APP, { version: 2, by: 'user-1' })
    expect(again.status).toBe('approved')
    expect(rows.filter((r) => r.status === 'approved')).toHaveLength(1)
  })

  it('a later edit supersedes the approval, so the old approval can no longer hand off', async () => {
    await withDirections()
    await service.chooseDirection(APP, { baseVersion: 1, directionId: 'a', by: 'merchant' })
    await service.approve(APP, { version: 2, by: 'user-1' })
    await service.patch(APP, { baseVersion: 2, patch: { constraints: ['Add delivery zones'] }, by: 'merchant' })
    expect(rows.find((r) => r.version === 2)!.status).toBe('superseded')
    await expectCode(service.handoff(APP, 2), ConflictException, 'BRIEF_STALE')
    await expectCode(service.approve(APP, { version: 2, by: 'user-1' }), ConflictException, 'BRIEF_STALE')
  })

  it('hands off the exact approved version with the complete selected design spec', async () => {
    await withDirections()
    await service.chooseDirection(APP, { baseVersion: 1, directionId: 'b', by: 'merchant' })
    await service.approve(APP, { version: 2, by: 'user-1' })
    const handoff = await service.handoff(APP, 2)
    expect(handoff.briefVersion).toBe(2)
    expect(handoff.selectedDirection).toEqual(direction('b', { name: 'Bold', density: 'compact' }))
    expect(handoff.brief.directions).toHaveLength(2)
  })

  it('refuses hand-off of a draft and reports a missing brief', async () => {
    await withDirections()
    await expectCode(service.handoff(APP, 1), ConflictException, 'BRIEF_STALE')
    await expectCode(service.handoff('other-app', 1), NotFoundException, 'BRIEF_NOT_FOUND')
    await expectCode(service.approve('other-app', { version: 1, by: 'u' }), NotFoundException, 'BRIEF_NOT_FOUND')
  })
})

describe('Durable repository copy (.seltra/brief.json)', () => {
  it('round-trips: database → file → parse gives the same content', async () => {
    await service.patch(APP, { baseVersion: 0, patch: { directions: [direction('a')], requirements: [{ id: 'r1', text: 'Mobile money checkout', agreed: true }] }, by: 'seltra' })
    const v2 = await service.chooseDirection(APP, { baseVersion: 1, directionId: 'a', by: 'merchant' })
    const file = repoCopy(v2)
    expect(file.endsWith('\n')).toBe(true)
    expect(repoCopy(v2)).toBe(file) // stable output: unchanged briefs do not create GitHub commits
    const { version: _v, status: _s, updatedAt: _u, updatedBy: _b, ...content } = v2
    expect(parseRepoCopy(file)).toEqual(validateBrief(content))
  })

  it('seeds an empty database from the repo copy (new sandbox / restored project) and never overwrites a newer record', async () => {
    const source = await service.patch('source-app', { baseVersion: 0, patch: { constraints: ['From GitHub'] }, by: 'seltra' })
    const imported = await service.importIfMissing(APP, repoCopy(source))
    expect(imported).toMatchObject({ imported: true, brief: { version: 1, constraints: ['From GitHub'] } })
    await service.patch(APP, { baseVersion: 1, patch: { constraints: ['Newer in the database'] }, by: 'merchant' })
    const second = await service.importIfMissing(APP, repoCopy(source))
    expect(second.imported).toBe(false)
    expect(second.brief!.constraints).toEqual(['Newer in the database'])
  })

  it('refuses a corrupt repo copy', async () => {
    await expectCode(service.importIfMissing(APP, '{not json'), BadRequestException, 'BRIEF_INVALID')
  })
})

describe('brief schema', () => {
  it('refuses duplicate ids and a selection that is not a current direction', () => {
    expect(() => applyPatch(emptyBrief(), { requirements: [{ id: 'r', text: 'a', agreed: true }, { id: 'r', text: 'b', agreed: false }] })).toThrow(/twice/)
    expect(() => applyPatch(emptyBrief(), { directions: [direction('a', { superseded: true })], selectedDirectionId: 'a' })).toThrow(/current directions/)
  })

  it('clears a selection with null and normalises colours', () => {
    const chosen = applyPatch(emptyBrief(), { directions: [direction('a', { palette: { background: '#ffffff', surface: '#f5f1ea', text: '#1a1a1a', primary: '#8a3b12', accent: '#e0b04b' } })], selectedDirectionId: 'a' })
    expect(chosen.directions[0].palette.background).toBe('#FFFFFF')
    expect(applyPatch(chosen, { selectedDirectionId: null }).selectedDirectionId).toBeUndefined()
  })

  it('keeps a direction\'s preview copy and refuses a malformed one', () => {
    const copy = { headline: 'Woven in Bonwire', products: [{ name: 'Kente stole', price: 'GH₵ 450' }], categories: ['Stoles'], photoQuery: 'kente loom' }
    const saved = applyPatch(emptyBrief(), { directions: [direction('a', { copy })] })
    expect(saved.directions[0].copy).toEqual(copy)
    expect(applyPatch(emptyBrief(), { directions: [direction('b')] }).directions[0].copy).toBeUndefined()
    const named = { ...copy, storeName: 'Nkuto Naturals' }
    expect(applyPatch(emptyBrief(), { directions: [direction('n', { copy: named })] }).directions[0].copy).toEqual(named)
    expect(() => applyPatch(emptyBrief(), { directions: [direction('c', { copy: { headline: '', products: [], categories: [] } })] })).toThrow(/headline/)
    expect(() => applyPatch(emptyBrief(), { directions: [direction('d', { copy: { headline: 'x', products: Array.from({ length: 7 }, () => ({ name: 'p' })), categories: [] } })] })).toThrow(/products/)
  })

  it('caps the brief size', () => {
    const big = Array.from({ length: 40 }, (_, i) => 'x'.repeat(290) + i)
    const many = Array.from({ length: 100 }, (_, i) => ({ id: `r${i}`, text: 'y'.repeat(490), agreed: true }))
    expect(() => applyPatch(emptyBrief(), { conversationFacts: big, constraints: big, requirements: many })).toThrow(/larger than/)
  })
})

describe('conflict replies keep the latest version', () => {
  it('the global error filter passes latestVersion through and nothing else extra', () => {
    const { GlobalExceptionFilter } = jest.requireActual('../common/global-exception.filter')
    let body: Record<string, unknown> = {}
    const response = { headersSent: false, setHeader: () => {}, status: () => ({ json: (value: Record<string, unknown>) => { body = value } }) }
    const host = { switchToHttp: () => ({ getResponse: () => response, getRequest: () => ({ headers: {}, method: 'POST', url: '/x' }) }) }
    new GlobalExceptionFilter().catch(new ConflictException({ code: 'BRIEF_CONFLICT', message: 'Reload.', latestVersion: 4, secret: 'no' }), host)
    expect(body).toMatchObject({ statusCode: 409, code: 'BRIEF_CONFLICT', message: 'Reload.', latestVersion: 4 })
    expect(body).not.toHaveProperty('secret')
  })
})
