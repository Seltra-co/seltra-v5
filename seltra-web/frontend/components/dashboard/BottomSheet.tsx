'use client'

import type { ReactNode } from 'react'
import { Drawer } from 'vaul'

/**
 * Phone-only bottom sheet on vaul (the drawer behind shadcn's Drawer): native-feeling drag physics with velocity,
 * rubber-banding and background scroll lock, while Radix underneath keeps the focus trap, Escape and backdrop tap.
 * Dragging the handle or the header down dismisses it; the list inside scrolls on its own.
 */
export function BottomSheet({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  return (
    <Drawer.Root open={open} onOpenChange={(next) => { if (!next) onClose() }} shouldScaleBackground={false}>
      <Drawer.Portal>
        <Drawer.Overlay className="fixed inset-0 z-50 bg-black/60 lg:hidden" />
        <Drawer.Content
          data-testid="mobile-nav-sheet"
          aria-describedby={undefined}
          className="fixed inset-x-0 bottom-0 z-50 flex max-h-[85dvh] flex-col rounded-t-[28px] border-t border-white/10 bg-[#1c1c1c] text-white shadow-[0_-24px_60px_rgba(0,0,0,0.55)] outline-none lg:hidden"
        >
          <div data-testid="mobile-nav-handle" className="shrink-0 px-5 pb-2 pt-3">
            <span aria-hidden="true" className="mx-auto block h-1.5 w-11 rounded-full bg-white/25" />
            <Drawer.Title className="mt-3 text-[1.35rem] font-semibold tracking-[-0.02em]">{title}</Drawer.Title>
          </div>
          <div data-vaul-no-drag className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-[max(1rem,env(safe-area-inset-bottom))]">{children}</div>
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  )
}
