'use client'

import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { Check, Undo2, X } from 'lucide-react'

type Point = { x: number; y: number }
type Stroke = { color: string; points: Point[] }

const COLORS = ['#ef4444', '#22c55e', '#facc15', '#ffffff'] as const

/**
 * Draw on a screenshot of the live preview, say what to change, and attach both to the next message.
 * The note goes into the chat box and the marked-up image rides along as an attachment.
 */
export function CorePreviewAnnotator({
  screenshot,
  onCancel,
  onAttach,
}: {
  screenshot: string
  onCancel: () => void
  onAttach: (file: File, note: string) => void
}) {
  const imageRef = useRef<HTMLImageElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const activeStrokeRef = useRef<Stroke | null>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [strokes, setStrokes] = useState<Stroke[]>([])
  const [activeStroke, setActiveStroke] = useState<Stroke | null>(null)
  const [color, setColor] = useState<string>(COLORS[0])
  const [note, setNote] = useState('')

  useEffect(() => {
    const image = imageRef.current
    const canvas = canvasRef.current
    if (!image || !canvas || !size.width || !size.height) return
    const context = canvas.getContext('2d')
    if (!context) return
    canvas.width = size.width
    canvas.height = size.height
    context.clearRect(0, 0, size.width, size.height)
    context.drawImage(image, 0, 0, size.width, size.height)
    context.lineCap = 'round'
    context.lineJoin = 'round'
    context.lineWidth = Math.max(4, size.width / 250)
    for (const stroke of [...strokes, ...(activeStroke ? [activeStroke] : [])]) {
      if (stroke.points.length < 2) continue
      context.strokeStyle = stroke.color
      context.beginPath()
      context.moveTo(stroke.points[0].x, stroke.points[0].y)
      for (const point of stroke.points.slice(1)) context.lineTo(point.x, point.y)
      context.stroke()
    }
  }, [size, screenshot, strokes, activeStroke])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onCancel() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onCancel])

  const pointFromEvent = (event: ReactPointerEvent<HTMLCanvasElement>): Point => {
    const bounds = event.currentTarget.getBoundingClientRect()
    return {
      x: ((event.clientX - bounds.left) / bounds.width) * size.width,
      y: ((event.clientY - bounds.top) / bounds.height) * size.height,
    }
  }

  const finishStroke = () => {
    if (activeStrokeRef.current) setStrokes((current) => [...current, activeStrokeRef.current!])
    activeStrokeRef.current = null
    setActiveStroke(null)
  }

  const attach = () => {
    const canvas = canvasRef.current
    if (!canvas) return
    canvas.toBlob((blob) => {
      if (!blob) return
      onAttach(new File([blob], 'annotated-core-preview.png', { type: 'image/png' }), note.trim())
    }, 'image/png')
  }

  return <div className="absolute inset-0 z-20 flex flex-col bg-black/70 backdrop-blur-sm" role="dialog" aria-label="Draw on the preview">
    <div className="flex flex-wrap items-center justify-between gap-2 px-3 pt-3">
      <div className="flex items-center gap-1 rounded-full border border-white/20 bg-white/10 p-1 shadow-lg backdrop-blur-xl">
        {COLORS.map((swatch) => <button key={swatch} type="button" onClick={() => setColor(swatch)} aria-label={`Pen colour ${swatch}`} aria-pressed={color === swatch} className="grid h-7 w-7 place-items-center rounded-full hover:bg-white/10"><span className="h-4 w-4 rounded-full ring-2 ring-offset-1 ring-offset-transparent" style={{ background: swatch, boxShadow: color === swatch ? '0 0 0 2px rgba(255,255,255,0.9)' : '0 0 0 1px rgba(255,255,255,0.25)' }} /></button>)}
        <span className="mx-0.5 h-4 w-px bg-white/20" />
        <button type="button" onClick={() => setStrokes((current) => current.slice(0, -1))} disabled={!strokes.length} className="grid h-7 w-7 place-items-center rounded-full text-white/80 hover:bg-white/15 disabled:opacity-30" aria-label="Undo last stroke"><Undo2 size={15} /></button>
      </div>
      <button type="button" onClick={onCancel} className="grid h-8 w-8 place-items-center rounded-full border border-white/20 bg-white/10 text-white/85 shadow-lg backdrop-blur-xl hover:bg-white/20" aria-label="Cancel drawing"><X size={16} /></button>
    </div>
    <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto p-3">
      <div className="relative max-h-full max-w-full" style={size.width && size.height ? { aspectRatio: `${size.width} / ${size.height}`, height: '100%' } : undefined}>
        <img ref={imageRef} src={screenshot} alt="Core preview screenshot" className="hidden" onLoad={(event) => setSize({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })} />
        <canvas
          ref={canvasRef}
          className="h-full max-h-full max-w-full touch-none cursor-crosshair rounded-lg shadow-2xl"
          aria-label="Annotated preview screenshot"
          onPointerDown={(event) => {
            event.currentTarget.setPointerCapture(event.pointerId)
            const stroke = { color, points: [pointFromEvent(event)] }
            activeStrokeRef.current = stroke
            setActiveStroke(stroke)
          }}
          onPointerMove={(event) => {
            if (!activeStrokeRef.current) return
            const stroke = { color: activeStrokeRef.current.color, points: [...activeStrokeRef.current.points, pointFromEvent(event)] }
            activeStrokeRef.current = stroke
            setActiveStroke(stroke)
          }}
          onPointerUp={finishStroke}
          onPointerCancel={finishStroke}
        />
      </div>
    </div>
    <div className="px-3 pb-3">
      <div className="mx-auto flex max-w-[560px] items-center gap-2 rounded-2xl border border-white/20 bg-white/10 p-1.5 pl-3 shadow-xl backdrop-blur-xl">
        <input value={note} onChange={(event) => setNote(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); attach() } }} placeholder="Say what to change (optional)" className="min-w-0 flex-1 bg-transparent text-[13px] text-white outline-none placeholder:text-white/45" />
        <button type="button" onClick={attach} disabled={!size.width || !size.height} className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-xl bg-[#16a34a] px-3 text-xs font-medium text-white hover:bg-[#15803d] disabled:opacity-40"><Check size={14} /> Add to chat</button>
      </div>
    </div>
  </div>
}
