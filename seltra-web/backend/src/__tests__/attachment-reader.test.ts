import { deflateRawSync } from 'node:zlib'
import { readZipEntries, understandAttachments } from '../ai/agents/attachment-reader'
import { attachmentBlock, attachmentRules } from '../ai/agents/planner-context'

/** A minimal zip writer for the tests (deflate or stored). */
function zip(files: Record<string, string>, stored = false): Buffer {
  const locals: Buffer[] = []
  const centrals: Buffer[] = []
  let offset = 0
  for (const [name, text] of Object.entries(files)) {
    const raw = Buffer.from(text)
    const data = stored ? raw : deflateRawSync(raw)
    const nameBytes = Buffer.from(name)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(stored ? 0 : 8, 8)
    local.writeUInt32LE(data.length, 18); local.writeUInt32LE(raw.length, 22); local.writeUInt16LE(nameBytes.length, 26)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(stored ? 0 : 8, 10)
    central.writeUInt32LE(data.length, 20); central.writeUInt32LE(raw.length, 24); central.writeUInt16LE(nameBytes.length, 28); central.writeUInt32LE(offset, 42)
    locals.push(local, nameBytes, data)
    centrals.push(central, nameBytes)
    offset += 30 + nameBytes.length + data.length
  }
  const centralBytes = Buffer.concat(centrals)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 8); end.writeUInt16LE(Object.keys(files).length, 10)
  end.writeUInt32LE(centralBytes.length, 12); end.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, centralBytes, end])
}

const dataUrl = (mime: string, bytes: Buffer | string) => `data:${mime};base64,${Buffer.from(bytes).toString('base64')}`

describe('reading what the merchant attached', () => {
  afterEach(() => { jest.restoreAllMocks(); delete process.env.CF_ACCOUNT_ID; delete process.env.CF_AI_API_TOKEN })

  it('reads zip entries, deflated and stored', () => {
    for (const stored of [false, true]) {
      const entries = readZipEntries(zip({ 'brief.txt': 'Sell shoes in Accra', 'img/logo.png': 'x' }, stored))
      expect(entries.map((entry) => entry.name)).toEqual(['brief.txt', 'img/logo.png'])
      expect(entries[0].read()?.toString()).toBe('Sell shoes in Accra')
    }
  })

  it('lists an archive and reads its text files', async () => {
    const result = await understandAttachments([{ name: 'assets.zip', type: 'application/zip', data: dataUrl('application/zip', zip({ 'README.md': 'Brand: Kente Kicks. Colours: gold and black.', 'photos/a.jpg': 'x' })) }])
    expect(result?.brief).toContain('assets.zip')
    expect(result?.brief).toContain('README.md')
    expect(result?.brief).toContain('Kente Kicks')
    expect(result?.unreadable).toEqual([])
  })

  it('reads the words of a Word document', async () => {
    const docx = zip({ 'word/document.xml': '<w:document><w:p><w:r><w:t>Menu: jollof, waakye</w:t></w:r></w:p></w:document>' })
    const result = await understandAttachments([{ name: 'menu.docx', type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', data: dataUrl('application/vnd.openxmlformats-officedocument.wordprocessingml.document', docx) }])
    expect(result?.brief).toContain('jollof, waakye')
  })

  it('reads plain text files and reports what it cannot read instead of guessing', async () => {
    const result = await understandAttachments([
      { name: 'notes.txt', type: 'text/plain', data: dataUrl('text/plain', 'Opening hours 8 to 6') },
      { name: 'contract.pdf', type: 'application/pdf', data: dataUrl('application/pdf', '%PDF-1.4') },
      { name: 'huge.zip', type: 'application/zip', data: 'too-large' },
    ])
    expect(result?.brief).toContain('Opening hours 8 to 6')
    expect(result?.unreadable).toEqual(['contract.pdf', 'huge.zip'])
  })

  it('has the vision model describe an image and marks page designs', async () => {
    process.env.CF_ACCOUNT_ID = 'acct'
    process.env.CF_AI_API_TOKEN = 'token'
    const fetchMock = jest.spyOn(global, 'fetch').mockResolvedValue(new Response(JSON.stringify({ choices: [{ message: { content: 'TYPE: page. A landing page for Native with a hero headline "Turn your company into a high-growth machine", a logo strip and six feature cards. Colours: blue-grey #7d93a8.' } }] }), { status: 200 }))
    const result = await understandAttachments([{ name: 'design.png', type: 'image/png', data: dataUrl('image/png', Buffer.alloc(64, 1)) }])
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(result?.hasDesign).toBe(true)
    expect(result?.brief).toContain('Turn your company into a high-growth machine')
  })

  it('reports an image as unreadable when no description can be made', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue(new Response('no', { status: 500 }))
    process.env.CF_ACCOUNT_ID = 'acct'
    process.env.CF_AI_API_TOKEN = 'token'
    const result = await understandAttachments([{ name: 'design.png', type: 'image/png', data: dataUrl('image/png', Buffer.alloc(64, 1)) }])
    expect(result).toEqual({ brief: '', unreadable: ['design.png'], hasDesign: false })
  })

  it('returns nothing when nothing was attached', async () => {
    expect(await understandAttachments(undefined)).toBeNull()
    expect(await understandAttachments([])).toBeNull()
  })

  it('tells the planner the attachment outranks the profile', () => {
    const understanding = { brief: 'Image "d.png": TYPE: page. Hero and cards.', unreadable: ['x.pdf'], hasDesign: true }
    expect(attachmentBlock(understanding)).toContain('Hero and cards')
    expect(attachmentBlock(understanding)).toContain('x.pdf')
    expect(attachmentRules(understanding)).toContain('outranks the merchant profile')
    expect(attachmentRules(understanding)).toContain('reproduce its layout')
    expect(attachmentBlock(null)).toBe('')
  })
})
