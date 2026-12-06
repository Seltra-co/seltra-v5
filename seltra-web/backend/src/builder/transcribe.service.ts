import { BadRequestException, ForbiddenException, HttpException, HttpStatus, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common'
import { JwtService } from '@nestjs/jwt'
import { resolveUserIdFromAuthorization } from '../auth/resolve-user'

/**
 * Voice input fallback for browsers without the Web Speech API (Firefox, iOS Safari, in-app browsers).
 *
 * The browser records a short clip with MediaRecorder and posts it here. The clip is transcribed and
 * discarded: audio and transcripts are never stored or logged, only sizes, durations and the provider.
 *
 * Primary: Workers AI @cf/openai/whisper-large-v3-turbo (US$0.0005 per audio minute).
 * Fallback: Groq whisper-large-v3-turbo (US$0.04 per audio hour, 10 s minimum per request).
 * A short initial prompt biases both towards Ghanaian and commerce terms merchants say often.
 */
export const TRANSCRIBE_LIMITS = {
  maxAudioBytes: 4 * 1024 * 1024, // about 2 minutes of Opus audio at typical browser bitrates
  perUserPerHour: 40,
  timeoutMs: 20_000,
}

export const TRANSCRIBE_PROMPT =
  'Seltra online store. Ghana, Accra, Kumasi, cedis, GHS, MoMo, mobile money, MTN, Telecel, AirtelTigo, Paystack, ' +
  'kente, shea butter, jollof, waakye, kelewele, Twi, akwaaba, medaase, WhatsApp, Instagram, TikTok, checkout, hero section.'

const ALLOWED_TYPES = new Set(['audio/webm', 'audio/ogg', 'audio/mp4', 'audio/mpeg', 'audio/wav', 'audio/x-wav', 'audio/aac', 'audio/m4a', 'audio/x-m4a'])

export type TranscribeInput = { audio?: string; mimeType?: string; language?: string }
export type TranscribeResult = { text: string; provider: 'workers-ai' | 'groq' }

type Fetch = typeof fetch

@Injectable()
export class TranscribeService {
  private readonly logger = new Logger(TranscribeService.name)
  private readonly usage = new Map<string, number[]>()

  /** Replaceable in tests. */
  fetchImpl: Fetch = (...args) => fetch(...args)
  now: () => number = Date.now

  constructor(private readonly jwt: JwtService) {}

  async transcribe(authorization: string | undefined, input: TranscribeInput): Promise<TranscribeResult> {
    const userId = await resolveUserIdFromAuthorization(authorization, this.jwt)
    if (!userId) throw new ForbiddenException('Sign in to use voice input.')

    const mimeType = String(input.mimeType ?? '').split(';')[0].trim().toLowerCase()
    if (!ALLOWED_TYPES.has(mimeType)) throw new BadRequestException('This audio format is not supported. Try again in a different browser.')
    if (typeof input.audio !== 'string' || !input.audio) throw new BadRequestException('No audio was received. Try recording again.')
    if (!/^[A-Za-z0-9+/=]+$/.test(input.audio.slice(0, 4096))) throw new BadRequestException('The recording could not be read. Try again.')
    const audio = Buffer.from(input.audio, 'base64')
    if (audio.length < 512) throw new BadRequestException('The recording was too short. Hold the microphone button and speak.')
    if (audio.length > TRANSCRIBE_LIMITS.maxAudioBytes) throw new BadRequestException('Recordings can be up to about 2 minutes. Record a shorter message.')
    this.takeQuota(userId)

    const language = /^[a-z]{2}$/.test(String(input.language ?? '')) ? String(input.language) : undefined
    const started = this.now()
    // Measured 2026-12-05 on a 9 s clip: Workers AI 4.3-5.5 s and exact; Groq 0.8-1.2 s with one place-name
    // slip ("Acra"). Workers AI is first by default because the Groq key is on the Free tier (20 RPM).
    // VOICE_TRANSCRIBE_ORDER=groq,workers-ai puts the faster provider first once Groq is on a paid tier.
    const available: Record<TranscribeResult['provider'], (() => Promise<string>) | undefined> = {
      'workers-ai': process.env.CLOUDFLARE_ACCOUNT_ID && process.env.CLOUDFLARE_API_TOKEN ? () => this.workersAi(audio, language) : undefined,
      groq: process.env.GROQ_API_KEY ? () => this.groq(audio, mimeType, language) : undefined,
    }
    const order = (process.env.VOICE_TRANSCRIBE_ORDER || 'workers-ai,groq').split(',').map((name) => name.trim())
    const attempts: Array<[TranscribeResult['provider'], () => Promise<string>]> = []
    for (const name of order) {
      const run = available[name as TranscribeResult['provider']]
      if (run && !attempts.some(([existing]) => existing === name)) attempts.push([name as TranscribeResult['provider'], run])
    }
    if (!attempts.length) throw new ServiceUnavailableException('Voice input is not available right now. Type your message instead.')

    for (const [provider, attempt] of attempts) {
      try {
        const text = (await attempt()).trim()
        this.logger.log(JSON.stringify({ event: 'voice_transcribed', provider, bytes: audio.length, ms: this.now() - started, chars: text.length }))
        return { text, provider }
      } catch (error) {
        this.logger.warn(JSON.stringify({ event: 'voice_transcribe_failed', provider, bytes: audio.length, error: error instanceof Error ? error.message.slice(0, 200) : 'unknown' }))
      }
    }
    throw new ServiceUnavailableException('We could not transcribe that recording. Try again, or type your message.')
  }

  private takeQuota(userId: string) {
    const hourAgo = this.now() - 3_600_000
    const recent = (this.usage.get(userId) ?? []).filter((at) => at > hourAgo)
    if (recent.length >= TRANSCRIBE_LIMITS.perUserPerHour) {
      throw new HttpException('You have used voice input a lot in the last hour. Type your message, or try again later.', HttpStatus.TOO_MANY_REQUESTS)
    }
    recent.push(this.now())
    this.usage.set(userId, recent)
  }

  private async workersAi(audio: Buffer, language?: string) {
    const url = `https://api.cloudflare.com/client/v4/accounts/${process.env.CLOUDFLARE_ACCOUNT_ID}/ai/run/@cf/openai/whisper-large-v3-turbo`
    const response = await this.fetchImpl(url, {
      method: 'POST',
      headers: { authorization: `Bearer ${process.env.CLOUDFLARE_API_TOKEN}`, 'content-type': 'application/json' },
      body: JSON.stringify({ audio: audio.toString('base64'), initial_prompt: TRANSCRIBE_PROMPT, ...(language ? { language } : {}) }),
      signal: AbortSignal.timeout(TRANSCRIBE_LIMITS.timeoutMs),
    })
    if (!response.ok) throw new Error(`workers-ai ${response.status}`)
    const json = (await response.json()) as { result?: { text?: string } }
    if (typeof json.result?.text !== 'string') throw new Error('workers-ai returned no text')
    return json.result.text
  }

  private async groq(audio: Buffer, mimeType: string, language?: string) {
    const form = new FormData()
    const extension = mimeType.split('/')[1]?.replace('x-', '') || 'webm'
    form.append('file', new Blob([new Uint8Array(audio)], { type: mimeType }), `voice.${extension === 'mpeg' ? 'mp3' : extension}`)
    form.append('model', 'whisper-large-v3-turbo')
    form.append('prompt', TRANSCRIBE_PROMPT)
    form.append('response_format', 'json')
    if (language) form.append('language', language)
    const response = await this.fetchImpl(`${process.env.GROQ_BASE_URL || 'https://api.groq.com/openai/v1'}/audio/transcriptions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${process.env.GROQ_API_KEY}` },
      body: form,
      signal: AbortSignal.timeout(TRANSCRIBE_LIMITS.timeoutMs),
    })
    if (!response.ok) throw new Error(`groq ${response.status}`)
    const json = (await response.json()) as { text?: string }
    if (typeof json.text !== 'string') throw new Error('groq returned no text')
    return json.text
  }
}
