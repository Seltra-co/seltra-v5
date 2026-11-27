'use client'

import { useEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react'

/** A stroke as fractions of the preview frame, so it can be redrawn at any size and composited onto a screenshot. */
export type AnnotationStroke = Array<{ x: number; y: number }>

export const ANNOTATION_COLOR = '#ef4444'

export function drawStrokes(context: CanvasRenderingContext2D, strokes: AnnotationStroke[], width: number, height: number) {
  context.lineCap = 'round'
  context.lineJoin = 'round'
  context.strokeStyle = ANNOTATION_COLOR
  context.lineWidth = Math.max(3, width / 300)
  for (const stroke of strokes) {
    if (stroke.length < 2) continue
    context.beginPath()
    context.moveTo(stroke[0].x * width, stroke[0].y * height)
    for (const point of stroke.slice(1)) context.lineTo(point.x * width, point.y * height)
    context.stroke()
  }
}

/** Freehand drawing straight over the live preview, like Lovable's Annotation mode. */
export function AnnotationLayer({ strokes, onCommit }: { strokes: AnnotationStroke[]; onCommit: (stroke: AnnotationStroke) => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const activeRef = useRef<AnnotationStroke | null>(null)

  const paint = () => {
    const canvas = canvasRef.current
    if (!canvas) return
    const rect = canvas.getBoundingClientRect()
    const dpr = window.devicePixelRatio || 1
    if (canvas.width !== Math.round(rect.width * dpr) || canvas.height !== Math.round(rect.height * dpr)) {
      canvas.width = Math.round(rect.width * dpr)
      canvas.height = Math.round(rect.height * dpr)
    }
    const context = canvas.getContext('2d')
    if (!context) return
    context.clearRect(0, 0, canvas.width, canvas.height)
    drawStrokes(context, [...strokes, ...(activeRef.current ? [activeRef.current] : [])], canvas.width, canvas.height)
  }

  useEffect(() => {
    paint()
    const canvas = canvasRef.current
    if (!canvas || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(paint)
    observer.observe(canvas)
    return () => observer.disconnect()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [strokes])

  const point = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    return { x: (event.clientX - rect.left) / rect.width, y: (event.clientY - rect.top) / rect.height }
  }
  const finish = () => {
    if (activeRef.current && activeRef.current.length > 1) onCommit(activeRef.current)
    activeRef.current = null
    paint()
  }

  return <canvas
    ref={canvasRef}
    aria-label="Draw on the preview"
    className="absolute inset-0 z-10 h-full w-full cursor-crosshair touch-none"
    onPointerDown={(event) => { event.currentTarget.setPointerCapture(event.pointerId); activeRef.current = [point(event)]; paint() }}
    onPointerMove={(event) => { if (!activeRef.current) return; activeRef.current = [...activeRef.current, point(event)]; paint() }}
    onPointerUp={finish}
    onPointerCancel={finish}
  />
}
