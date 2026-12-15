import type { CoreClient } from './client'
import { createCoreFrameRingBuffer, isKnownCoreChannel, parseCoreEventFrame } from './core-event.mjs'
import { isSilentCoreChannel } from './core-silent-channels.mjs'
import { connectionFailureMessage, isAccessDeniedError, isPermanentConnectionError } from './core-connection-errors.mjs'

export class CoreEvents {
  private socket?: WebSocket
  private stopped = false
  private retry = 500
  private opening = false
  private timer?: number
  private stableTimer?: number
  private reconnectStartedAt = 0
  private reconnectFailureShown = false
  private lastEventId?: string
  private generation = 0
  private listenersAttached = false
  private pingTimer?: number
  private authFailureCount = 0
  // Set when the Backend/Core rejected this project permanently (404, repeated
  // 401/403). Focus/online events must not restart the loop; only an explicit
  // retryNow() from the UI clears it.
  private permanentFailure = false
  private readonly frameDiagnostics = createCoreFrameRingBuffer(50)
  private readonly resumeOnFocus = () => {
    if (!this.permanentFailure && document.visibilityState === 'visible') this.retryNow()
  }

  constructor(
    private readonly client: CoreClient,
    private readonly onFrame: (frame: { channel?: string; payload: unknown }) => void,
    private readonly onStatus: (connected: boolean) => void,
    private readonly onError: (message: string) => void = () => undefined,
    private readonly beforeConnect?: () => Promise<void>,
    private readonly onFrameReceived: () => void = () => undefined,
  ) {}

  connect() {
    this.stopped = false
    this.reconnectStartedAt ||= Date.now()
    if (!this.listenersAttached) {
      window.addEventListener('online', this.resumeOnFocus)
      window.addEventListener('focus', this.resumeOnFocus)
      // A page restored from the back/forward cache comes back with its socket already gone.
      window.addEventListener('pageshow', this.resumeOnFocus)
      document.addEventListener('visibilitychange', this.resumeOnFocus)
      this.listenersAttached = true
      // Mobile carriers drop idle connections. The gateway forwards this and the runtime ignores it; the outbound
      // bytes keep the path open and make a dead socket fail (and reconnect) sooner.
      this.pingTimer = window.setInterval(() => this.send('client:ping', {}), 22_000)
    }
    if (this.opening || this.socket?.readyState === WebSocket.CONNECTING || this.socket?.readyState === WebSocket.OPEN) return
    void this.open()
  }

  retryNow() {
    if (this.socket?.readyState === WebSocket.OPEN || this.socket?.readyState === WebSocket.CONNECTING) return
    this.permanentFailure = false
    this.authFailureCount = 0
    this.generation += 1
    if (this.timer) window.clearTimeout(this.timer)
    this.timer = undefined
    if (this.stableTimer) window.clearTimeout(this.stableTimer)
    this.stableTimer = undefined
    this.stopped = true
    this.opening = false
    const previous = this.socket
    this.socket = undefined
    // The Core server invalidates the runtime session as soon as this socket
    // closes. Clear consumers' cached runtime ID before opening the replacement
    // socket so an RPC cannot race with that invalidation and get a 403.
    this.onStatus(false)
    if (previous) {
      previous.onclose = null
      previous.onerror = null
      previous.onmessage = null
      previous.onopen = null
      previous.close(1000, 'Retry requested')
    }
    this.retry = 500
    this.reconnectStartedAt = Date.now()
    this.reconnectFailureShown = false
    this.stopped = false
    this.onError('')
    void this.open()
  }

  private async open() {
    if (this.stopped || this.opening) return
    this.opening = true
    const generation = this.generation
    try {
      await this.beforeConnect?.()
      if (this.stopped || generation !== this.generation) return
      const ticket = await this.client.wsTicket()
      if (this.stopped || generation !== this.generation) return
      const url = this.client.eventsUrl
      url.searchParams.set('ticket', ticket)
      url.searchParams.set('runId', this.client.traceId)
      if (this.lastEventId) url.searchParams.set('cursor', this.lastEventId)
      const socket = new WebSocket(url)
      const projectId = this.client.workspaceId ?? null
      socket.onopen = () => {
        if (generation !== this.generation) return
        this.authFailureCount = 0
        console.info(JSON.stringify({ event: 'core_project_phase', projectId, phase: 'WS open', at: new Date().toISOString(), monotonicMs: Math.round(performance.now()) }))
      }
      socket.binaryType = 'arraybuffer'
      this.socket = socket
      socket.onmessage = async (event) => {
        if (generation !== this.generation) return
        let source = ''
        let diagnosticRecorded = false
        try {
          this.onFrameReceived()
          if (typeof event.data === 'string') source = event.data
          else if (event.data instanceof Blob) source = await event.data.text()
          else if (event.data instanceof ArrayBuffer) source = new TextDecoder().decode(event.data)
          else if (ArrayBuffer.isView(event.data)) source = new TextDecoder().decode(event.data)
          else throw new Error(`Unsupported websocket frame: ${Object.prototype.toString.call(event.data)}`)
          const { channel, payload } = parseCoreEventFrame(source)
          this.frameDiagnostics.push(source, channel)
          diagnosticRecorded = true
          if (channel) {
            if (!isKnownCoreChannel(channel) && !isSilentCoreChannel(channel, payload) && process.env.NODE_ENV !== 'production') {
              console.warn('[core-events] Received an unhandled Core channel', { channel })
            }
            this.lastEventId = (payload as { cursor?: string } | null)?.cursor ?? this.lastEventId
            this.onFrame({ channel, payload })
            if (channel === 'web:session') {
              this.onStatus(true)
              this.onError('')
              this.reconnectStartedAt = Date.now()
              this.reconnectFailureShown = false
              if (this.stableTimer) window.clearTimeout(this.stableTimer)
              this.stableTimer = window.setTimeout(() => {
                this.stableTimer = undefined
                if (generation === this.generation && socket.readyState === WebSocket.OPEN) this.retry = 500
              }, 30_000)
            }
          } else {
            if (process.env.NODE_ENV !== 'production') {
              console.warn('[core-events] Received a frame without a channel')
            }
            this.onFrame({ payload })
          }
        } catch (error) {
          if (source && !diagnosticRecorded) {
            this.frameDiagnostics.push(source, undefined)
          }
          console.warn('[core-events] Could not process WebSocket frame', error)
          socket.close(1011, 'Invalid event frame')
        }
      }
      socket.onclose = () => {
        if (generation !== this.generation) return
        if (this.stableTimer) window.clearTimeout(this.stableTimer)
        this.stableTimer = undefined
        this.onStatus(false)
        if (!this.stopped) this.scheduleRetry()
      }
      socket.onerror = () => {
        if (generation !== this.generation) return
        socket.close()
      }
    } catch (error) {
      if (generation !== this.generation) return
      this.onStatus(false)
      if (isAccessDeniedError(error)) {
        if (this.authFailureCount < 1) {
          this.authFailureCount += 1
          if (!this.stopped) this.scheduleRetry()
          return
        }
        this.stopped = true
        this.permanentFailure = true
        this.onError(connectionFailureMessage(error))
        return
      }
      if (isPermanentConnectionError(error)) {
        this.stopped = true
        this.permanentFailure = true
        this.onError(connectionFailureMessage(error))
      } else if (!this.stopped) this.scheduleRetry()
    } finally {
      if (generation === this.generation) this.opening = false
    }
  }

  private scheduleRetry() {
    if (!this.reconnectFailureShown && Date.now() - this.reconnectStartedAt >= 120_000) {
      this.reconnectFailureShown = true
      this.onError('Seltra could not reconnect to your project yet. Your saved work is safe; retry or contact support.')
    }
    const delay = Math.round(this.retry * (0.75 + Math.random() * 0.5))
    this.retry = Math.min(this.retry * 2, 8_000)
    this.timer = window.setTimeout(() => {
      this.timer = undefined
      void this.open()
    }, delay)
  }

  send(channel: string, payload: unknown) {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify({ channel, payload }))
  }

  getFrameDiagnostics() {
    return this.frameDiagnostics.snapshot()
  }

  close() {
    this.generation += 1
    this.stopped = true
    this.opening = false
    if (this.timer) window.clearTimeout(this.timer)
    this.timer = undefined
    if (this.stableTimer) window.clearTimeout(this.stableTimer)
    this.stableTimer = undefined
    this.socket?.close(1000, 'Builder closed')
    if (this.listenersAttached) {
      window.removeEventListener('online', this.resumeOnFocus)
      window.removeEventListener('focus', this.resumeOnFocus)
      window.removeEventListener('pageshow', this.resumeOnFocus)
      window.clearInterval(this.pingTimer)
      document.removeEventListener('visibilitychange', this.resumeOnFocus)
      this.listenersAttached = false
    }
  }

}
