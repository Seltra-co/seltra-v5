'use client'

import createGlobe from 'cobe'
import { useEffect, useRef } from 'react'

const ACCRA: [number, number] = [5.6037, -0.187]
const LOCATIONS: [number, number][] = [
  [6.5244, 3.3792], // Lagos
  [-1.2921, 36.8219], // Nairobi
  [-33.9249, 18.4241], // Cape Town
  [51.5072, -0.1276], // London
  [40.7128, -74.006], // New York
  [-23.5505, -46.6333], // São Paulo
  [1.3521, 103.8198], // Singapore
  [35.6762, 139.6503], // Tokyo
  [-33.8688, 151.2093], // Sydney
]
const ARCS = LOCATIONS.map((to) => ({ from: ACCRA, to }))

export function CareersPolaroidGlobe() {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const frameRef = useRef<HTMLDivElement>(null)
  const phiRef = useRef(0)
  const dragRef = useRef({ active: false, x: 0, phi: 0 })

  useEffect(() => {
    const canvas = canvasRef.current
    const frame = frameRef.current
    if (!canvas || !frame) return

    let size = 0
    let globe: ReturnType<typeof createGlobe> | undefined
    let animationFrame = 0
    let disposed = false
    const theta = 0.15

    const resize = () => {
      if (disposed) return
      const bounds = frame.getBoundingClientRect()
      const nextSize = Math.floor(Math.min(bounds.width, bounds.height))
      if (!nextSize || nextSize === size) return
      size = nextSize
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      canvas.width = Math.floor(size * dpr)
      canvas.height = Math.floor(size * dpr)
      canvas.style.width = `${size}px`
      canvas.style.height = `${size}px`
      globe?.destroy()
      globe = createGlobe(canvas, {
        devicePixelRatio: dpr,
        width: canvas.width,
        height: canvas.height,
        phi: phiRef.current,
        theta,
        dark: 1,
        diffuse: 1.25,
        scale: 0.92,
        mapSamples: 16000,
        mapBrightness: 5,
        baseColor: [0.025, 0.035, 0.03],
        markerColor: [0.28, 0.88, 0.49],
        glowColor: [0.04, 0.25, 0.12],
        offset: [0, 0],
        markers: [
          { location: ACCRA, size: 0.07, color: [0.28, 0.88, 0.49] },
          ...LOCATIONS.map((location) => ({ location, size: 0.035, color: [0.28, 0.88, 0.49] as [number, number, number] })),
        ],
        arcs: ARCS,
        arcColor: [0.28, 0.88, 0.49],
        arcWidth: 0.5,
        arcHeight: 0.3,
        markerElevation: 0.015,
      })
    }

    const animate = () => {
      if (disposed) return
      if (!dragRef.current.active) phiRef.current += 0.003
      globe?.update({ phi: phiRef.current, theta })
      animationFrame = requestAnimationFrame(animate)
    }

    const observer = new ResizeObserver(resize)
    observer.observe(frame)
    resize()
    animationFrame = requestAnimationFrame(animate)

    const pointerDown = (event: PointerEvent) => {
      dragRef.current = { active: true, x: event.clientX, phi: phiRef.current }
      frame.setPointerCapture(event.pointerId)
      frame.classList.add('is-dragging')
    }
    const pointerMove = (event: PointerEvent) => {
      if (!dragRef.current.active) return
      phiRef.current = dragRef.current.phi + ((event.clientX - dragRef.current.x) / Math.max(size, 1)) * 4
    }
    const pointerUp = () => {
      dragRef.current.active = false
      frame.classList.remove('is-dragging')
    }
    const keyDown = (event: KeyboardEvent) => {
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault()
        phiRef.current += event.key === 'ArrowLeft' ? -0.12 : 0.12
      }
    }

    frame.addEventListener('pointerdown', pointerDown)
    frame.addEventListener('pointermove', pointerMove)
    frame.addEventListener('pointerup', pointerUp)
    frame.addEventListener('pointercancel', pointerUp)
    frame.addEventListener('keydown', keyDown)
    return () => {
      disposed = true
      cancelAnimationFrame(animationFrame)
      observer.disconnect()
      globe?.destroy()
      frame.removeEventListener('pointerdown', pointerDown)
      frame.removeEventListener('pointermove', pointerMove)
      frame.removeEventListener('pointerup', pointerUp)
      frame.removeEventListener('pointercancel', pointerUp)
      frame.removeEventListener('keydown', keyDown)
    }
  }, [])

  return (
    <div className="relative mx-auto flex w-full max-w-[540px] items-center justify-center">
      <div
        ref={frameRef}
        className="careers-green-globe relative aspect-square w-full max-w-[540px] touch-pan-y select-none"
        role="application"
        aria-label="Interactive green globe with curved routes connecting Accra to Seltra team locations. Drag to rotate or use the arrow keys."
        tabIndex={0}
      >
        <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" aria-hidden="true" />
      </div>
      <style jsx>{`
        .careers-green-globe { cursor: grab; }
        .careers-green-globe.is-dragging { cursor: grabbing; }
      `}</style>
    </div>
  )
}
