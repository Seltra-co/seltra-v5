'use client'

import { Children, createContext, useContext, useRef, type ReactNode } from 'react'
import { motion, useMotionValue, useReducedMotion, useSpring, useTransform, type MotionValue } from 'framer-motion'
import { cn } from '@/lib/utils'

/**
 * A magnifying dock in the style of Magic UI's Dock (https://magicui.design/docs/components/dock): every slot grows
 * with its distance to the pointer and eases back with the same spring (mass 0.1, stiffness 150, damping 12).
 *
 * One deliberate difference, and it is what keeps a fast sweep smooth: distances are measured to where each slot
 * RESTS (start + index * (size + gap)), not to its live, mid-animation box. The pointer therefore never chases a
 * slot that its own magnification is pushing away, and the hot path reads the container once per event instead of
 * measuring every slot (no layout reads per slot). The macOS dock works the same way.
 *
 * `axis="x"` is the bottom dock; `axis="y"` is the same effect for a vertical rail.
 */
type DockContextValue = {
  pointer: MotionValue<number>
  start: MotionValue<number>
  axis: 'x' | 'y'
  size: number
  magnification: number
  distance: number
  gap: number
  enabled: boolean
}
const DockContext = createContext<DockContextValue | null>(null)
const IndexContext = createContext(0)

export function Dock({ axis = 'x', size = 40, magnification = 60, distance = 140, gap = 8, centered = false, className, children, ...rest }: {
  axis?: 'x' | 'y'; size?: number; magnification?: number; distance?: number
  /** The dock is centred on a fixed point (for example `left-1/2 -translate-x-1/2`) and grows around it as items magnify. */
  centered?: boolean
  /** The gap between slots in px; it must match the `gap-*` class on `className`. */
  gap?: number; className?: string; children: ReactNode
} & Omit<React.HTMLAttributes<HTMLDivElement>, 'children' | 'className'>) {
  const pointer = useMotionValue(Infinity)
  const start = useMotionValue(0)
  const reduceMotion = useReducedMotion()
  const ref = useRef<HTMLDivElement>(null)
  const padding = useRef(0)
  const count = Children.count(children)

  const readPadding = () => {
    const element = ref.current
    if (!element) return
    const style = getComputedStyle(element)
    padding.current = parseFloat(axis === 'x' ? style.paddingLeft : style.paddingTop) || 0
  }

  return <DockContext.Provider value={{ pointer, start, axis, size, magnification, distance, gap, enabled: !reduceMotion }}>
    <div
      {...rest}
      ref={ref}
      className={cn('flex', axis === 'x' ? 'items-center' : 'flex-col items-center', className)}
      onPointerEnter={(event) => { if (event.pointerType === 'mouse') readPadding() }}
      onPointerMove={(event) => {
        if (event.pointerType !== 'mouse' || !ref.current) return
        const box = ref.current.getBoundingClientRect()
        if (centered) {
          // Rest length is known, so the rest start is exact however far the dock has grown around its centre.
          const restLength = count * size + (count - 1) * gap + padding.current * 2
          const middle = axis === 'x' ? box.left + box.width / 2 : box.top + box.height / 2
          start.set(middle - restLength / 2 + padding.current)
        } else start.set((axis === 'x' ? box.left : box.top) + padding.current)
        pointer.set(axis === 'x' ? event.clientX : event.clientY)
      }}
      onPointerLeave={() => pointer.set(Infinity)}
    >
      {Children.toArray(children).map((child, index) => <IndexContext.Provider key={index} value={index}>{child}</IndexContext.Provider>)}
    </div>
  </DockContext.Provider>
}

/**
 * One magnifying slot.
 * - default: the slot grows and its content scales with it.
 * - `scaleContent={false}`: Magic UI's own behaviour. Only the slot grows (neighbours spread apart); the icon and
 *   its button keep their size, so nothing is resampled.
 * - `fixed`: the slot never changes size; only the content scales.
 */
export function DockItem({ className, innerClassName, children, fixed = false, scaleContent = true }: {
  className?: string; innerClassName?: string; children: ReactNode; fixed?: boolean; scaleContent?: boolean
}) {
  const dock = useContext(DockContext)
  const index = useContext(IndexContext)
  if (!dock) throw new Error('DockItem must be used inside <Dock>')
  const { pointer, start, size, magnification, distance, gap, enabled } = dock
  const offset = useTransform(pointer, (value) => {
    if (!Number.isFinite(value)) return Infinity
    return value - (start.get() + index * (size + gap) + size / 2)
  })
  const target = useTransform(offset, [-distance, 0, distance], [size, enabled ? magnification : size, size])
  const length = useSpring(target, { mass: 0.1, stiffness: 150, damping: 12 })
  const top = Math.max(magnification, size + 1)
  const scale = useTransform(length, [size, top], [1, top / size])
  const zIndex = useTransform(scale, (value) => (value > 1.02 ? 2 : 1))

  if (fixed) {
    return <div style={{ width: size, height: size }} className={cn('relative flex shrink-0 items-center justify-center', className)}>
      <motion.div style={{ width: size, height: size, scale, zIndex, willChange: 'transform' }} className={cn('relative flex shrink-0 items-center justify-center', innerClassName)}>
        {children}
      </motion.div>
    </div>
  }
  if (!scaleContent) {
    return <motion.div style={{ width: length, height: length }} className={cn('flex shrink-0 items-center justify-center', className)}>{children}</motion.div>
  }
  return <motion.div style={{ width: length, height: length, willChange: 'width, height' }} className={cn('flex aspect-square shrink-0 items-center justify-center', className)}>
    <motion.div style={{ width: size, height: size, scale, transformOrigin: '50% 50%' }} className={cn('flex shrink-0 items-center justify-center', innerClassName)}>
      {children}
    </motion.div>
  </motion.div>
}
