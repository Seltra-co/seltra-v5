'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronLeft, ChevronRight, Copy, Download, ImageIcon, Minus, Paperclip, PencilLine, Plus, Redo2, Scan, Undo2, X } from 'lucide-react'
import { toast } from 'sonner'
import { AnnotationLayer, drawStrokes, type AnnotationStroke } from '@/components/dashboard/AnnotationLayer'

export type ViewerImage = { url: string; name: string }

const ZOOM_STEPS = [0.5, 0.75, 1, 1.5, 2, 3]

const blobOf = async (url: string) => (await fetch(url)).blob()
const asPng = async (url: string): Promise<Blob> => {
  const blob = await blobOf(url)
  if (blob.type === 'image/png') return blob
  const bitmap = await createImageBitmap(blob)
  const canvas = document.createElement('canvas')
  canvas.width = bitmap.width; canvas.height = bitmap.height
  canvas.getContext('2d')?.drawImage(bitmap, 0, 0)
  return await new Promise<Blob>((resolve, reject) => canvas.toBlob((out) => out ? resolve(out) : reject(new Error('png')), 'image/png'))
}

/**
 * The image viewer opened from the chat's image grid: a roomy card with the file name, "N of M", Draw, Add to chat,
 * Download and Copy, previous / next arrows, and a zoom pill. Follows the theme (see .image-viewer in globals.css).
 */
export function ImageViewer({ images, index, onIndex, onClose, onAddToChat }: {
  images: ViewerImage[]; index: number; onIndex: (index: number) => void; onClose: () => void; onAddToChat?: (file: File) => void
}) {
  const image = images[index]
  const [zoomIndex, setZoomIndex] = useState(2)
  const [drawing, setDrawing] = useState(false)
  const [strokes, setStrokes] = useState<AnnotationStroke[]>([])
  const [redo, setRedo] = useState<AnnotationStroke[]>([])
  const [busy, setBusy] = useState(false)
  const imgRef = useRef<HTMLImageElement>(null)
  const zoom = ZOOM_STEPS[zoomIndex]

  const go = useCallback((delta: number) => {
    onIndex((index + delta + images.length) % images.length)
    setZoomIndex(2); setDrawing(false); setStrokes([]); setRedo([])
  }, [index, images.length, onIndex])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { if (drawing) setDrawing(false); else onClose() }
      else if (event.key === 'ArrowLeft' && !drawing) go(-1)
      else if (event.key === 'ArrowRight' && !drawing) go(1)
    }
    window.addEventListener('keydown', onKey)
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = previous }
  }, [drawing, go, onClose])

  if (!image || typeof document === 'undefined') return null

  const download = async () => {
    try {
      const url = URL.createObjectURL(await blobOf(image.url))
      const link = document.createElement('a'); link.href = url; link.download = image.name; link.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 2000)
    } catch { toast.error('Could not download this image.') }
  }
  const copy = async () => {
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': await asPng(image.url) })])
      toast.success('Image copied')
    } catch { toast.error('Your browser blocked copying this image.') }
  }
  const addToChat = async (annotated?: Blob) => {
    if (!onAddToChat) return
    setBusy(true)
    try {
      const blob = annotated ?? await blobOf(image.url)
      const name = annotated ? image.name.replace(/\.[a-z0-9]+$/i, '') + '-annotated.png' : image.name
      onAddToChat(new File([blob], name, { type: blob.type || 'image/png' }))
      toast.success(annotated ? 'Your drawing is attached. Say what to change and send.' : 'Image added to your message.')
      onClose()
    } catch { toast.error('Could not add this image to the chat.') } finally { setBusy(false) }
  }
  const finishDrawing = () => {
    const element = imgRef.current
    if (!element || !strokes.length) return
    const canvas = document.createElement('canvas')
    canvas.width = element.naturalWidth; canvas.height = element.naturalHeight
    const context = canvas.getContext('2d')
    if (!context) return
    context.drawImage(element, 0, 0)
    drawStrokes(context, strokes, canvas.width, canvas.height)
    canvas.toBlob((blob) => { if (blob) void addToChat(blob) }, 'image/png')
  }

  const button = 'iv-button inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-[14px] font-medium'

  return createPortal(
    <div className="image-viewer fixed inset-0 z-[200] flex items-center justify-center p-3 sm:p-8" role="dialog" aria-modal="true" aria-label={`Image ${index + 1} of ${images.length}`} onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <div className="iv-card relative flex h-full max-h-[760px] w-full max-w-[1780px] flex-col overflow-hidden rounded-[28px]">
        <header className="flex flex-wrap items-center gap-3 px-6 pb-2 pt-5 sm:px-9">
          <span className="iv-chip grid h-10 w-10 shrink-0 place-items-center rounded-xl"><ImageIcon className="h-5 w-5" /></span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[18px] font-semibold leading-tight">{image.name}</p>
            <p className="iv-muted text-[14px]">Image</p>
          </div>
          <span className="iv-muted mr-1 text-[14px] tabular-nums">{index + 1} of {images.length}</span>
          <button type="button" onClick={() => { setDrawing((value) => !value); setStrokes([]); setRedo([]) }} aria-pressed={drawing} className={button}><PencilLine className="h-4 w-4" />Draw</button>
          {onAddToChat && <button type="button" onClick={() => void addToChat()} disabled={busy} className={button}><Paperclip className="h-4 w-4" />Add to chat</button>}
          <button type="button" onClick={() => void download()} className={button}><Download className="h-4 w-4" />Download</button>
          <button type="button" onClick={() => void copy()} className={button}><Copy className="h-4 w-4" />Copy</button>
          <button type="button" onClick={onClose} aria-label="Close" className="iv-button grid h-9 w-9 place-items-center rounded-full"><X className="h-5 w-5" /></button>
        </header>

        <div className="relative min-h-0 flex-1 overflow-auto">
          <div className="grid min-h-full min-w-full place-items-center p-6" style={{ width: zoom > 1 ? `${zoom * 100}%` : undefined }}>
            <div className="relative inline-block" style={{ transform: zoom <= 1 ? `scale(${zoom})` : undefined }}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img ref={imgRef} key={image.url} src={image.url} alt={image.name} draggable={false} className="iv-image block max-h-[min(58vh,520px)] w-auto max-w-full rounded-xl object-contain" style={zoom > 1 ? { maxHeight: 'none', width: '100%' } : undefined} />
              {drawing && <AnnotationLayer strokes={strokes} onCommit={(stroke) => { setStrokes((current) => [...current, stroke]); setRedo([]) }} />}
            </div>
          </div>
        </div>

        {images.length > 1 && !drawing && <>
          <button type="button" onClick={() => go(-1)} aria-label="Previous image" className="iv-arrow absolute left-3 top-1/2 grid h-[52px] w-[52px] -translate-y-1/2 place-items-center rounded-full sm:left-5"><ChevronLeft className="h-6 w-6" /></button>
          <button type="button" onClick={() => go(1)} aria-label="Next image" className="iv-arrow absolute right-3 top-1/2 grid h-[52px] w-[52px] -translate-y-1/2 place-items-center rounded-full sm:right-5"><ChevronRight className="h-6 w-6" /></button>
        </>}

        <div className="iv-pill absolute bottom-5 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-full p-1.5 text-[14px]">
          {drawing ? <>
            <span className="px-3 font-medium">Draw on the image</span>
            <button type="button" onClick={() => setStrokes((current) => { if (!current.length) return current; setRedo((r) => [...r, current[current.length - 1]]); return current.slice(0, -1) })} disabled={!strokes.length} aria-label="Undo" className="iv-pill-button grid h-9 w-9 place-items-center rounded-full"><Undo2 className="h-4 w-4" /></button>
            <button type="button" onClick={() => setRedo((r) => { if (!r.length) return r; setStrokes((current) => [...current, r[r.length - 1]]); return r.slice(0, -1) })} disabled={!redo.length} aria-label="Redo" className="iv-pill-button grid h-9 w-9 place-items-center rounded-full"><Redo2 className="h-4 w-4" /></button>
            <button type="button" onClick={() => { setStrokes([]); setRedo([]) }} disabled={!strokes.length} className="iv-pill-button h-9 rounded-full px-3 font-medium">Clear</button>
            <button type="button" onClick={finishDrawing} disabled={!strokes.length || busy} className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[#16a34a] px-3.5 font-medium text-white hover:bg-[#15803d] disabled:opacity-40"><Check className="h-4 w-4" />Add to chat</button>
          </> : <>
            <button type="button" onClick={() => setZoomIndex(2)} aria-label="Fit to screen" className="iv-pill-button grid h-9 w-9 place-items-center rounded-full"><Scan className="h-4 w-4" /></button>
            <span className="iv-pill-divider mx-0.5 h-5 w-px" />
            <button type="button" onClick={() => setZoomIndex((value) => Math.max(0, value - 1))} disabled={zoomIndex === 0} aria-label="Zoom out" className="iv-pill-button grid h-9 w-9 place-items-center rounded-full"><Minus className="h-4 w-4" /></button>
            <span className="w-14 text-center tabular-nums">{Math.round(zoom * 100)}%</span>
            <button type="button" onClick={() => setZoomIndex((value) => Math.min(ZOOM_STEPS.length - 1, value + 1))} disabled={zoomIndex === ZOOM_STEPS.length - 1} aria-label="Zoom in" className="iv-pill-button grid h-9 w-9 place-items-center rounded-full"><Plus className="h-4 w-4" /></button>
          </>}
        </div>
      </div>
    </div>,
    document.body,
  )
}
