'use client'

import * as Dialog from '@radix-ui/react-dialog'
import { motion, useDragControls, useReducedMotion } from 'framer-motion'
import type { ReactNode } from 'react'

/**
 * Phone-only bottom sheet. Radix provides the focus trap, Escape, backdrop tap and body scroll lock (which keeps
 * the page's scroll position); dragging the handle down dismisses it.
 */
export function BottomSheet({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  const drag = useDragControls()
  const reduceMotion = useReducedMotion()
  return (
    <Dialog.Root open={open} onOpenChange={(next) => { if (!next) onClose() }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/60 lg:hidden" />
        <Dialog.Content asChild aria-describedby={undefined}>
          <motion.div
            data-testid="mobile-nav-sheet"
            initial={reduceMotion ? false : { y: '100%' }}
            animate={{ y: 0 }}
            transition={{ type: 'spring', stiffness: 420, damping: 40 }}
            drag="y"
            dragControls={drag}
            dragListener={false}
            dragConstraints={{ top: 0, bottom: 0 }}
            dragElastic={{ top: 0, bottom: 0.7 }}
            onDragEnd={(_, info) => { if (info.offset.y > 90 || info.velocity.y > 600) onClose() }}
            className="fixed inset-x-0 bottom-0 z-50 flex max-h-[85dvh] flex-col rounded-t-[28px] border-t border-white/10 bg-[#1c1c1c] text-white shadow-[0_-24px_60px_rgba(0,0,0,0.55)] outline-none lg:hidden"
          >
            <div data-testid="mobile-nav-handle" onPointerDown={(event) => drag.start(event)} className="shrink-0 cursor-grab touch-none px-5 pb-2 pt-3">
              <span aria-hidden="true" className="mx-auto block h-1.5 w-11 rounded-full bg-white/25" />
              <Dialog.Title className="mt-3 text-[1.35rem] font-semibold tracking-[-0.02em]">{title}</Dialog.Title>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-[max(1rem,env(safe-area-inset-bottom))]">{children}</div>
          </motion.div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
