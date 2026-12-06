jest.mock('../auth/resolve-user', () => ({ resolveUserIdFromAuthorization: jest.fn(async (auth?: string) => (auth ? 'user-1' : null)) }))

import { TranscribeService, TRANSCRIBE_LIMITS, TRANSCRIBE_PROMPT } from '../builder/transcribe.service'

const audio = Buffer.alloc(4096, 7).toString('base64')
const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body }) as Response
const fail = (status: number) => ({ ok: false, status, json: async () => ({}) }) as Response

function service(fetchImpl: jest.Mock) {
  const instance = new TranscribeService({} as any)
  instance.fetchImpl = fetchImpl as any
  return instance
}

describe('TranscribeService', () => {
  const saved = { ...process.env }
  beforeEach(() => {
    process.env.CLOUDFLARE_ACCOUNT_ID = 'acct'
    process.env.CLOUDFLARE_API_TOKEN = 'cf-token'
    process.env.GROQ_API_KEY = 'groq-key'
  })
  afterAll(() => { process.env = saved })

  it('requires a signed-in user', async () => {
    await expect(service(jest.fn()).transcribe(undefined, { audio, mimeType: 'audio/webm' })).rejects.toThrow('Sign in')
  })

  it('transcribes with Workers AI and biases towards Ghanaian terms', async () => {
    const fetchImpl = jest.fn(async () => ok({ result: { text: ' Add MoMo checkout ' } }))
    const result = await service(fetchImpl).transcribe('Bearer t', { audio, mimeType: 'audio/webm;codecs=opus', language: 'en' })
    expect(result).toEqual({ text: 'Add MoMo checkout', provider: 'workers-ai' })
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toContain('/ai/run/@cf/openai/whisper-large-v3-turbo')
    expect(JSON.parse(String(init.body))).toMatchObject({ initial_prompt: TRANSCRIBE_PROMPT, language: 'en' })
  })

  it('falls back to Groq when Workers AI fails', async () => {
    const fetchImpl = jest.fn().mockResolvedValueOnce(fail(503)).mockResolvedValueOnce(ok({ text: 'kente' }))
    expect(await service(fetchImpl).transcribe('Bearer t', { audio, mimeType: 'audio/mp4' })).toEqual({ text: 'kente', provider: 'groq' })
    expect(fetchImpl.mock.calls[1][0]).toContain('/audio/transcriptions')
  })

  it('honours VOICE_TRANSCRIBE_ORDER', async () => {
    process.env.VOICE_TRANSCRIBE_ORDER = 'groq,workers-ai'
    const fetchImpl = jest.fn(async () => ok({ text: 'fast' }))
    expect(await service(fetchImpl).transcribe('Bearer t', { audio, mimeType: 'audio/webm' })).toEqual({ text: 'fast', provider: 'groq' })
    delete process.env.VOICE_TRANSCRIBE_ORDER
  })

  it('returns a clear error when every provider fails', async () => {
    await expect(service(jest.fn(async () => fail(500))).transcribe('Bearer t', { audio, mimeType: 'audio/webm' })).rejects.toThrow('could not transcribe')
  })

  it('rejects unsupported types, tiny clips and oversized clips before calling a provider', async () => {
    const fetchImpl = jest.fn()
    const s = service(fetchImpl)
    await expect(s.transcribe('Bearer t', { audio, mimeType: 'video/mp4' })).rejects.toThrow('not supported')
    await expect(s.transcribe('Bearer t', { audio: 'AAAA', mimeType: 'audio/webm' })).rejects.toThrow('too short')
    const big = Buffer.alloc(TRANSCRIBE_LIMITS.maxAudioBytes + 1).toString('base64')
    await expect(s.transcribe('Bearer t', { audio: big, mimeType: 'audio/webm' })).rejects.toThrow('2 minutes')
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('limits requests per user per hour', async () => {
    const s = service(jest.fn(async () => ok({ result: { text: 'hi' } })))
    for (let i = 0; i < TRANSCRIBE_LIMITS.perUserPerHour; i += 1) await s.transcribe('Bearer t', { audio, mimeType: 'audio/webm' })
    await expect(s.transcribe('Bearer t', { audio, mimeType: 'audio/webm' })).rejects.toThrow('last hour')
  })
})
