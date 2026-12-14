'use client'

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useRouter } from 'next/navigation'
import { Check, ChevronDown, FileText, Image as ImageIcon, Mic, Paperclip, Sparkles, Wrench, X, Plus, Figma } from 'lucide-react'
import { AuthFlowModal } from '@/components/marketing/AuthFlowModal'
import { TypewriterPlaceholder } from '@/components/marketing/TypewriterPlaceholder'
import { savePendingBuild } from '@/lib/builder/pending'
import { ATTACHMENT_ACCEPT, COMPOSER_LIMITS, IMAGE_ACCEPT, createWindowLimiter, isAllowedAttachment } from '@/lib/builder/composer-limits'
import { cn } from '@/lib/utils'

type Mode = 'build' | 'chat' | 'plan'
type Rec = { lang: string; interimResults: boolean; continuous: boolean; onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null; onerror: (() => void) | null; onend: (() => void) | null; start: () => void; stop: () => void }
type RecWindow = Window & { SpeechRecognition?: new () => Rec; webkitSpeechRecognition?: new () => Rec }

export function MarketingComposer({ prompts, hero = false }: { prompts: string[]; hero?: boolean }) {
  const [text, setText] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const [fileNotice, setFileNotice] = useState('')
  // Signed-out visitors can use everything here, but within page-level limits; files stay in this browser until sign-in.
  const sendLimiter = useRef(createWindowLimiter(COMPOSER_LIMITS.sendsPerMinute, 60_000))
  const attachLimiter = useRef(createWindowLimiter(COMPOSER_LIMITS.attachesPerMinute, 60_000))
  const voiceLimiter = useRef(createWindowLimiter(COMPOSER_LIMITS.voiceSessionsPerFiveMinutes, 5 * 60_000))
  const voiceTimeout = useRef<ReturnType<typeof setTimeout> | null>(null)
  /** Brief: at most 3 allowed files per prompt, 10 MB each and 25 MB together. Duplicates are skipped. */
  const addFiles = (incoming: File[]) => {
    if (!incoming.length) return
    const wait = attachLimiter.current.take()
    if (wait) { setFileNotice(`You're adding files quickly. Try again in ${wait}s.`); return }
    const key = (file: File) => `${file.name}:${file.size}:${file.lastModified}`
    const seen = new Set(files.map(key))
    const tooLarge = incoming.find((file) => file.size > COMPOSER_LIMITS.maxFileBytes)
    const blocked = incoming.find((file) => file.size <= COMPOSER_LIMITS.maxFileBytes && !isAllowedAttachment(file))
    const candidates = incoming.filter((file) => !seen.has(key(file)) && isAllowedAttachment(file))
    const room = Math.max(0, COMPOSER_LIMITS.maxFiles - files.length)
    let total = files.reduce((sum, file) => sum + file.size, 0)
    const accepted: File[] = []
    for (const file of candidates.slice(0, room)) {
      if (total + file.size > COMPOSER_LIMITS.maxTotalBytes) break
      accepted.push(file)
      total += file.size
    }
    setFileNotice(tooLarge
      ? `${tooLarge.name} is larger than 10 MB.`
      : blocked
        ? `${blocked.name} can't be attached. Use an image, PDF, text, CSV or Word, Excel or PowerPoint file.`
        : candidates.length > room ? `You can attach up to ${COMPOSER_LIMITS.maxFiles} files to one message.`
          : accepted.length < Math.min(candidates.length, room) ? 'Attachments can add up to 25 MB per message.' : '')
    if (accepted.length) setFiles([...files, ...accepted])
  }
  const [filePreviews, setFilePreviews] = useState<(string | null)[]>([])
  const [mode, setMode] = useState<Mode>('build')
  const [menu, setMenu] = useState<'attachments' | 'mode' | null>(null)
  const [recording, setRecording] = useState(false)
  const [transcript, setTranscript] = useState('')
  const [waveform, setWaveform] = useState(Array.from({ length: 48 }, () => 0.08))
  const [loading, setLoading] = useState(false)
  const [authOpen, setAuthOpen] = useState(false)
  const [authSession, setAuthSession] = useState(0)
  const fileRef = useRef<HTMLInputElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const attachmentsButtonRef = useRef<HTMLButtonElement>(null)
  const modeButtonRef = useRef<HTMLButtonElement>(null)
  const attachmentsMenuRef = useRef<HTMLDivElement>(null)
  const modeMenuRef = useRef<HTMLDivElement>(null)
  const [menuPosition, setMenuPosition] = useState<{ top: number; left: number; maxHeight: number } | null>(null)
  const recognition = useRef<Rec | null>(null)
  const voiceBase = useRef('')
  const voiceDraft = useRef('')
  const voicePauseTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const audioStream = useRef<MediaStream | null>(null)
  const analyser = useRef<AnalyserNode | null>(null)
  const audioContext = useRef<AudioContext | null>(null)
  const animationFrame = useRef<number | null>(null)
  const router = useRouter()
  const stopMeter = () => {
    if (animationFrame.current !== null) cancelAnimationFrame(animationFrame.current)
    animationFrame.current = null
    audioStream.current?.getTracks().forEach((track) => track.stop())
    audioStream.current = null
    analyser.current = null
    if (audioContext.current && audioContext.current.state !== 'closed') void audioContext.current.close()
    audioContext.current = null
  }
  const startMeter = async () => {
    try {
      if (!navigator.mediaDevices?.getUserMedia) return
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      audioStream.current = stream
      const context = new AudioContext()
      audioContext.current = context
      const meter = context.createAnalyser()
      meter.fftSize = 256
      meter.smoothingTimeConstant = 0.78
      context.createMediaStreamSource(stream).connect(meter)
      analyser.current = meter
      const bins = new Uint8Array(meter.frequencyBinCount)
      const draw = () => {
        if (!analyser.current) return
        analyser.current.getByteFrequencyData(bins)
        setWaveform(Array.from({ length: 48 }, (_, i) => Math.max(0.06, Math.min(1, bins[Math.min(bins.length - 1, Math.floor((i / 48) * bins.length * 0.72))] / 190))))
        animationFrame.current = requestAnimationFrame(draw)
      }
      animationFrame.current = requestAnimationFrame(draw)
    } catch { /* Transcription can still work where microphone metering is blocked. */ }
  }
  useEffect(() => () => {
    if (animationFrame.current !== null) cancelAnimationFrame(animationFrame.current)
    if (voicePauseTimer.current) clearTimeout(voicePauseTimer.current)
    if (voiceTimeout.current) clearTimeout(voiceTimeout.current)
    audioStream.current?.getTracks().forEach((track) => track.stop())
    if (audioContext.current && audioContext.current.state !== 'closed') void audioContext.current.close()
  }, [])
  useEffect(() => {
    const urls = files.map((file) => file.type.startsWith('image/') ? URL.createObjectURL(file) : null)
    setFilePreviews(urls)
    return () => urls.forEach((url) => { if (url) URL.revokeObjectURL(url) })
  }, [files])
  const token = () => localStorage.getItem('seltra:token')
  /** Holds the prompt and files in this browser, then signs the visitor in before anything runs. Figma import only
   * ever starts from the signed-in dashboard. */
  const handoff = async (figma = false) => {
    await savePendingBuild({ prompt: text.trim().slice(0, COMPOSER_LIMITS.maxPromptChars), mode, files, figma })
    if (!token()) { setAuthSession((n) => n + 1); setAuthOpen(true); return }
    router.push('/dashboard')
  }
  const send = async () => {
    if ((!text.trim() && !files.length) || loading) return
    const wait = sendLimiter.current.take()
    if (wait) { setFileNotice(`Please wait ${wait}s before sending again.`); return }
    setLoading(true)
    try {
      await handoff()
      setLoading(false)
    } catch {
      setLoading(false)
    }
  }
  const revealVoiceDraft = () => {
    if (voicePauseTimer.current) clearTimeout(voicePauseTimer.current)
    voicePauseTimer.current = null
    const spoken = voiceDraft.current.trim()
    if (!spoken) return
    setTranscript(spoken)
    setText(`${voiceBase.current}${voiceBase.current ? ' ' : ''}${spoken}`)
    requestAnimationFrame(() => {
      if (!textareaRef.current) return
      textareaRef.current.style.height = 'auto'
      textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 128)}px`
    })
  }
  const clearVoiceTimeout = () => { if (voiceTimeout.current) clearTimeout(voiceTimeout.current); voiceTimeout.current = null }
  const finishVoice = () => {
    clearVoiceTimeout()
    revealVoiceDraft()
    recognition.current?.stop()
    stopMeter()
    setRecording(false)
  }
  const discardVoice = () => {
    clearVoiceTimeout()
    if (voicePauseTimer.current) clearTimeout(voicePauseTimer.current)
    voicePauseTimer.current = null
    voiceDraft.current = ''
    recognition.current?.stop()
    stopMeter()
    setRecording(false)
    setText(voiceBase.current)
    setTranscript('')
  }
  const toggleVoice = () => {
    if (recording) { finishVoice(); return }
    const Constructor = (window as RecWindow).SpeechRecognition ?? (window as RecWindow).webkitSpeechRecognition
    if (!Constructor) { setTranscript('Live speech recognition is not available in this browser.'); return }
    const wait = voiceLimiter.current.take()
    if (wait) { setFileNotice(`Voice is resting for a moment. Try again in ${wait}s.`); return }
    const rec = new Constructor()
    recognition.current = rec
    voiceBase.current = text.trim()
    rec.lang = navigator.language || 'en-US'
    rec.interimResults = true
    rec.continuous = true
    rec.onresult = (event) => {
      let result = ''
      for (let i = 0; i < event.results.length; i++) result += event.results[i][0]?.transcript ?? ''
      voiceDraft.current = result
      if (voicePauseTimer.current) clearTimeout(voicePauseTimer.current)
      voicePauseTimer.current = setTimeout(revealVoiceDraft, 700)
    }
    rec.onend = () => { revealVoiceDraft(); setRecording(false); stopMeter() }
    rec.onerror = () => { setRecording(false); stopMeter() }
    setTranscript('Listening…')
    voiceBase.current = text.trim()
    voiceDraft.current = ''
    setRecording(true)
    rec.start()
    void startMeter()
    clearVoiceTimeout()
    voiceTimeout.current = setTimeout(() => finishVoice(), COMPOSER_LIMITS.maxVoiceMs)
  }
  const pickFiles = (accept: string) => { if (!fileRef.current) return; fileRef.current.accept = accept; fileRef.current.click() }
  useLayoutEffect(() => {
    if (!menu) { setMenuPosition(null); return }
    const anchor = menu === 'attachments' ? attachmentsButtonRef.current : modeButtonRef.current
    const popup = menu === 'attachments' ? attachmentsMenuRef.current : modeMenuRef.current
    if (!anchor || !popup) return
    const updatePosition = () => {
      const anchorRect = anchor.getBoundingClientRect()
      const popupRect = popup.getBoundingClientRect()
      const width = Math.min(popupRect.width, window.innerWidth - 16)
      const height = Math.min(popupRect.height, 260)
      const below = window.innerHeight - anchorRect.bottom - 16
      const above = anchorRect.top - 16
      const opensAbove = below < height && above > below
      const availableHeight = Math.max(0, Math.min(height, opensAbove ? above : below))
      const preferredTop = opensAbove ? anchorRect.top - availableHeight - 8 : anchorRect.bottom + 8
      const top = Math.max(8, Math.min(preferredTop, Math.max(8, window.innerHeight - availableHeight - 8)))
      const preferredLeft = menu === 'attachments' ? anchorRect.left : anchorRect.right - width
      const left = Math.max(8, Math.min(preferredLeft, window.innerWidth - width - 8))
      setMenuPosition({ top, left, maxHeight: availableHeight })
    }
    updatePosition()
    window.addEventListener('resize', updatePosition)
    window.addEventListener('scroll', updatePosition, true)
    return () => {
      window.removeEventListener('resize', updatePosition)
      window.removeEventListener('scroll', updatePosition, true)
    }
  }, [menu])
  return <>
    <div className={cn('landing-prompt relative mx-auto flex min-h-[108px] w-full flex-col justify-between overflow-visible text-left sm:min-h-[112px]', hero ? 'max-w-[532px]' : 'max-w-[564px]')}>
      <div className="relative px-4 pt-4 sm:px-6">
        {!text && !transcript && <TypewriterPlaceholder prompts={prompts} typingSpeed={35} deleteSpeed={18} pauseDuration={1600} active={!text} resumeDelay={200} className="pointer-events-none absolute inset-x-5 top-4 text-sm leading-6 text-neutral-400 sm:inset-x-6 sm:text-sm max-sm:max-h-12 max-sm:overflow-hidden" />}
        <textarea ref={textareaRef} onPaste={(e) => { const pasted = Array.from(e.clipboardData?.files ?? []); if (pasted.length) { e.preventDefault(); addFiles(pasted) } }} onDragOver={(e) => { if (Array.from(e.dataTransfer.types).includes('Files')) e.preventDefault() }} onDrop={(e) => { const dropped = Array.from(e.dataTransfer?.files ?? []); if (dropped.length) { e.preventDefault(); addFiles(dropped) } }} value={text} onChange={(e) => { setText(e.target.value); e.currentTarget.style.height = 'auto'; e.currentTarget.style.height = `${Math.min(e.currentTarget.scrollHeight, 128)}px` }} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send() } }} aria-label="Describe what you want Seltra to build" maxLength={COMPOSER_LIMITS.maxPromptChars} rows={1} className="composer-textarea composer-textarea-light relative z-10 min-h-12 sm:min-h-7 max-h-32 w-full resize-none overflow-y-auto whitespace-pre-wrap break-words bg-transparent text-[15px] leading-6 text-neutral-900 focus:outline-none sm:text-base" />
      </div>
      {fileNotice && <p role="status" className="mx-5 mb-1 text-xs text-amber-700">{fileNotice}</p>}
      {files.length > 0 && <div className="mx-5 mb-1 flex max-w-[calc(100%-2.5rem)] gap-2 overflow-x-auto pb-1">{files.map((file, i) => <div key={`${file.name}-${i}`} className="relative h-[84px] w-[96px] shrink-0 overflow-hidden rounded-xl border border-black/10 bg-neutral-100">{filePreviews[i] ? <img src={filePreviews[i] ?? ''} alt={file.name} className="h-full w-full object-cover" /> : <div className="flex h-full flex-col items-center justify-center gap-1 px-2 text-neutral-500"><FileText className="h-6 w-6"/><span className="w-full truncate text-center text-[10px]">{file.name}</span></div>}<span className="absolute inset-x-0 bottom-0 truncate bg-gradient-to-t from-black/70 to-transparent px-1.5 pb-1 pt-4 text-[10px] text-white">{file.name}</span><button type="button" aria-label={`Remove ${file.name}`} onClick={() => setFiles((current) => current.filter((_, index) => index !== i))} className="absolute right-1 top-1 grid h-5 w-5 place-items-center rounded-full bg-black/65 text-white"><X className="h-3 w-3"/></button></div>)}</div>}
      {recording && <div className="mx-4 mb-2 flex min-h-12 items-center gap-2 rounded-full border border-black/10 bg-neutral-50 px-2.5 py-1.5 sm:mx-5"><button type="button" aria-label="Discard voice input" onClick={discardVoice} className="grid h-8 w-8 shrink-0 place-items-center rounded-full border border-black/10 text-neutral-600 hover:bg-white"><X className="h-4 w-4"/></button><div className="flex h-8 min-w-0 flex-1 items-center justify-center gap-[2px] overflow-hidden" role="img" aria-label="Live microphone waveform">{waveform.slice(0, 40).map((level, i) => <span key={i} className="w-[3px] shrink-0 rounded-full bg-neutral-500/90 transition-[height] duration-75" style={{ height: `${Math.max(2, Math.round(level * 28))}px` }}/>)}</div><span className="sr-only" aria-live="polite">{transcript || 'Listening'}</span><button type="button" aria-label="Stop voice transcription" onClick={finishVoice} className="grid h-8 w-8 shrink-0 place-items-center rounded-full border border-black/10 bg-white text-neutral-700"><span className="h-3 w-3 rounded-[3px] bg-current"/></button><button type="button" aria-label="Use voice transcription" onClick={finishVoice} className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-neutral-900 text-white"><Check className="h-4 w-4"/></button></div>}
      <div className="flex items-center justify-between gap-2 px-3 pb-3 pt-2.5 sm:gap-3 sm:px-5 sm:pb-4 sm:pt-3">
        <div className="relative"><button ref={attachmentsButtonRef} type="button" aria-label={menu === 'attachments' ? 'Close attachments menu' : 'Add attachments'} aria-expanded={menu === 'attachments'} onClick={() => setMenu(menu === 'attachments' ? null : 'attachments')} className="flex h-10 w-10 items-center justify-center rounded-full border border-black/[0.08] bg-white text-neutral-500 transition-all duration-200 hover:-translate-y-0.5 hover:border-green-600/25 hover:bg-green-50 hover:text-green-700 hover:shadow-md active:translate-y-0 active:scale-95 sm:h-9 sm:w-9">{menu === 'attachments' ? <X className="h-4 w-4 transition-transform duration-200"/> : <Plus className="h-4 w-4 transition-transform duration-200"/>}</button>
          {menu === 'attachments' && typeof document !== 'undefined' && createPortal(<div ref={attachmentsMenuRef} style={{ position: 'fixed', top: menuPosition?.top ?? 8, left: menuPosition?.left ?? 8, maxHeight: menuPosition?.maxHeight, visibility: menuPosition ? 'visible' : 'hidden' }} className="z-[1000] w-56 max-w-[calc(100vw-1rem)] overflow-y-auto rounded-2xl border border-black/10 bg-white p-1.5 text-neutral-800 shadow-xl shadow-black/10"><button type="button" onClick={() => { setMenu(null); pickFiles(ATTACHMENT_ACCEPT) }} className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm transition-colors hover:bg-neutral-100"><Paperclip className="h-4 w-4"/>Attach files</button><button type="button" onClick={() => { setMenu(null); pickFiles(IMAGE_ACCEPT) }} className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm transition-colors hover:bg-neutral-100"><ImageIcon className="h-4 w-4"/>Attach image</button><button type="button" onClick={() => { setMenu(null); void handoff(true) }} className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm transition-colors hover:bg-neutral-100"><Figma className="h-4 w-4 text-fuchsia-600"/>Import from Figma</button></div>, document.body)}
          <input ref={fileRef} type="file" multiple className="hidden" onChange={(e) => { addFiles(Array.from(e.target.files ?? [])); e.currentTarget.value = '' }}/>
        </div>
        <div className="flex items-center gap-1 sm:gap-1.5"><div className="relative"><button ref={modeButtonRef} type="button" aria-expanded={menu === 'mode'} onClick={() => setMenu(menu === 'mode' ? null : 'mode')} className={cn('inline-flex items-center gap-1 rounded-full px-2.5 py-2 text-[13px] font-medium transition-colors sm:px-3 sm:text-sm', menu === 'mode' ? 'bg-neutral-100 text-neutral-900' : 'text-neutral-500 hover:bg-neutral-50 hover:text-neutral-800')}>{mode === 'build' ? 'Build' : mode === 'plan' ? 'Plan' : 'Chat'}<ChevronDown className={cn('h-4 w-4 transition-transform duration-200', menu === 'mode' && 'rotate-180')}/></button>
          {menu === 'mode' && typeof document !== 'undefined' && createPortal(<div ref={modeMenuRef} style={{ position: 'fixed', top: menuPosition?.top ?? 8, left: menuPosition?.left ?? 8, maxHeight: menuPosition?.maxHeight, visibility: menuPosition ? 'visible' : 'hidden' }} className="z-[1000] w-64 max-w-[calc(100vw-1rem)] overflow-y-auto rounded-2xl border border-black/10 bg-white p-1.5 text-neutral-800 shadow-xl shadow-black/10">{([['build','Build','Make changes directly',Wrench],['chat','Chat','Ask anything, explore ideas',Sparkles],['plan','Plan','Detailed spec for complex builds',FileText]] as const).map(([value,label,desc,Icon])=><button key={value} type="button" onClick={() => { setMode(value); setMenu(null) }} className={cn('flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors', mode === value ? 'bg-neutral-100' : 'hover:bg-neutral-100')}><Icon className="h-4 w-4 text-green-600"/><span className="min-w-0 flex-1"><span className="block text-sm font-medium">{label}{value === 'chat' && <small className="ml-2 rounded-full bg-blue-600 px-2 py-0.5 text-white">Free</small>}</span><span className="block text-xs text-neutral-500">{desc}</span></span>{mode === value && <Check className="h-4 w-4 text-green-600"/>}</button>)}</div>, document.body)}</div>
          <button type="button" onClick={toggleVoice} aria-label={recording ? 'Stop voice input' : 'Start voice input'} className={cn('flex h-10 w-10 items-center justify-center rounded-full text-neutral-400 hover:bg-neutral-50 hover:text-neutral-700 sm:h-9 sm:w-9', recording && 'bg-green-50 text-green-700')}><Mic className="h-4 w-4"/></button>
          <button type="button" onClick={() => void send()} disabled={(!text.trim() && !files.length) || loading} className="flex h-10 w-10 items-center justify-center rounded-full bg-[#16a34a] text-white hover:bg-[#15803d] disabled:opacity-40 sm:h-9 sm:w-9" title="Continue to Seltra">{loading ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white"/> : <img src="/seltra/icons/send.png" alt="Send" className="h-[18px] w-[18px] object-contain"/>}</button>
        </div>
      </div>
    </div>
    <AuthFlowModal key={authSession} open={authOpen} nextPath="/dashboard" onClose={() => setAuthOpen(false)}/>
  </>
}
