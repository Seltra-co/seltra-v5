import { generateBriefImage, sourceStockImage, stripTextCues } from '../builder/stock-image'

const jpegBytes = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(30 * 1024, 7)])
const okResponse = () => new Response(JSON.stringify({ result: { image: jpegBytes.toString('base64') }, success: true }), { status: 200 })

describe('generated blueprint images', () => {
  const saved = { ...process.env }

  beforeEach(() => {
    process.env.MODEL_ACCOUNT_ID = 'acct'
    process.env.MODEL_API_KEY = 'token'
    delete process.env.IMAGE_GEN_DISABLED
    delete process.env.PEXELS_API_KEY
    delete process.env.PIXABAY_API_KEY
    delete process.env.UNSPLASH_ACCESS_KEY
  })

  afterEach(() => {
    process.env = { ...saved }
  })

  it('generates from the whole brief and tells the model to avoid text and brands', async () => {
    const fetcher = jest.fn().mockResolvedValue(okResponse())
    const image = await generateBriefImage('Whipped shea butter jar on a wooden shelf in Kumasi', fetcher as unknown as typeof fetch)
    expect(image?.provider).toBe('seltra-ai')
    expect(image?.mimeType).toBe('image/jpeg')
    const [url, init] = fetcher.mock.calls[0]
    expect(String(url)).toContain('/accounts/acct/ai/run/')
    const sent = JSON.parse(String((init as RequestInit).body)) as { prompt: string }
    expect(sent.prompt).toContain('Whipped shea butter jar on a wooden shelf in Kumasi')
    expect(sent.prompt).toMatch(/no text, no logos, no brand names/i)
  })

  it('returns nothing when credentials are missing, disabled, or the provider fails', async () => {
    const failing = jest.fn().mockResolvedValue(new Response('{}', { status: 500 }))
    expect(await generateBriefImage('x jar', failing as unknown as typeof fetch)).toBeUndefined()
    process.env.IMAGE_GEN_DISABLED = 'true'
    const never = jest.fn()
    expect(await generateBriefImage('x jar', never as unknown as typeof fetch)).toBeUndefined()
    expect(never).not.toHaveBeenCalled()
    delete process.env.IMAGE_GEN_DISABLED
    delete process.env.MODEL_ACCOUNT_ID
    delete process.env.MODEL_API_KEY
    delete process.env.CLOUDFLARE_ACCOUNT_ID
    delete process.env.CLOUDFLARE_API_TOKEN
    expect(await generateBriefImage('x jar', never as unknown as typeof fetch)).toBeUndefined()
  })

  it('prefers the generated image and does not call stock providers', async () => {
    process.env.UNSPLASH_ACCESS_KEY = 'unsplash'
    const fetcher = jest.fn().mockResolvedValue(okResponse())
    const image = await sourceStockImage('Black soap bars stacked on a tray', fetcher as unknown as typeof fetch)
    expect(image.provider).toBe('seltra-ai')
    expect(fetcher).toHaveBeenCalledTimes(1)
  })
})

describe('stripTextCues', () => {
  it('removes the words that make an image model draw pseudo-text, and keeps the product description', () => {
    const cleaned = stripTextCues('Clean product photograph of a short amber glass jar with a white paper label reading Shea Butter, on a stone plinth, handwritten tag')
    expect(cleaned).toMatch(/amber glass jar/)
    expect(cleaned).toMatch(/stone plinth/)
    expect(cleaned).not.toMatch(/label|handwritten|tag|reading/i)
  })
  it('leaves a brief without text cues untouched', () => {
    expect(stripTextCues('Warm lifestyle photograph of hands whipping shea butter in a calabash')).toBe('Warm lifestyle photograph of hands whipping shea butter in a calabash')
  })
})
