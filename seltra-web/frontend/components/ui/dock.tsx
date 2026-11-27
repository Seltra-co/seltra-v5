'use client'

import { createContext, useContext, useRef, type ReactNode } from 'react'
import { motion, useMotionValue, useReducedMotion, useSpring, useTransform, type MotionValue } from 'framer-motion'
import { cn } from '@/lib/utils'

/**
 * A magnifying dock in the style of Magic UI's Dock (https://magicui.design/docs/components/dock): every item grows
 * with its distance to the pointer and eases back with a spring. It runs on motion values, so hovering never
 * re-renders React, and it switches itself off for touch input and for people who ask for reduced motion.
 * `axis="x"` is the macOS bottom dock; `axis="y"` is the same effect for a vertical rail.
 */
type DockContextValue = { pointer: MotionValue<number>; axis: 'x' | 'y'; size: number; magnification: number; distance: number; enabled: boolean }
const DockContext = createContext<DockContextValue | null>(null)

export function Dock({ axis = 'x', size = 40, magnification = 60, distance = 140, className, children, ...rest }: {
  axis?: 'x' | 'y'; size?: number; magnification?: number; distance?: number; className?: string; children: ReactNode
} & Omit<React.HTMLAttributes<HTMLDivElement>, 'children' | 'className'>) {
  const pointer = useMotionValue(Infinity)
  const reduceMotion = useReducedMotion()
  return <DockContext.Provider value={{ pointer, axis, size, magnification, distance, enabled: !reduceMotion }}>
    <div
      {...rest}
      className={cn('flex', axis === 'x' ? 'items-end' : 'flex-col items-center', className)}
      onPointerMove={(event) => { if (event.pointerType === 'mouse') pointer.set(axis === 'x' ? event.clientX : event.clientY) }}
      onPointerLeave={() => pointer.set(Infinity)}
    >
      {children}
    </div>
  </DockContext.Provider>
}

/** One magnifying slot. Its box grows (so neighbours make room, as in macOS) and its content scales with it. */
export function DockItem({ className, innerClassName, children, fixed = false, scaleContent = true }: { className?: string; innerClassName?: string; children: ReactNode; fixed?: boolean; scaleContent?: boolean }) {
  const dock = useContext(DockContext)
  if (!dock) throw new Error('DockItem must be used inside <Dock>')
  const ref = useRef<HTMLDivElement>(null)
  const { pointer, axis, size, magnification, distance, enabled } = dock
  const offset = useTransform(pointer, (value) => {
    const bounds = ref.current?.getBoundingClientRect()
    if (!bounds || !Number.isFinite(value)) return Infinity
    return axis === 'x' ? value - bounds.x - bounds.width / 2 : value - bounds.y - bounds.height / 2
  })
  const target = useTransform(offset, [-distance, 0, distance], [size, enabled ? magnification : size, size])
  const length = useSpring(target, { mass: 0.1, stiffness: 150, damping: 12 })
  const top = Math.max(magnification, size + 1)
  const scale = useTransform(length, [size, top], [1, top / size])
  const zIndex = useTransform(scale, (value) => (value > 1.02 ? 2 : 1))
  // fixed: the slot never changes size, so neighbours stay put and the pointer never chases a moving target;
  // only the icon scales (a compositor-only transform). Free: the slot grows and pushes its neighbours (macOS).
  if (fixed) {
    return <div ref={ref} style={{ width: size, height: size }} className={cn('relative flex shrink-0 items-center justify-center', className)}>
      <motion.div style={{ width: size, height: size, scale, zIndex, willChange: 'transform' }} className={cn('relative flex shrink-0 items-center justify-center', innerClassName)}>
        {children}
      </motion.div>
    </div>
  }
  // scaleContent=false is Magic UI's own behaviour: only the slot grows (neighbours spread apart); the icon and its
  // button keep their size, so nothing is resampled and nothing shimmers.
  if (!scaleContent) {
    return <motion.div ref={ref} style={{ width: length, height: length }} className={cn('flex shrink-0 items-center justify-center', className)}>{children}</motion.div>
  }
  return <motion.div ref={ref} style={{ width: length, height: length, willChange: 'width, height' }} className={cn('flex aspect-square shrink-0 items-center justify-center', className)}>
    <motion.div style={{ width: size, height: size, scale, transformOrigin: '50% 50%' }} className={cn('flex shrink-0 items-center justify-center', innerClassName)}>
      {children}
    </motion.div>
  </motion.div>
}
