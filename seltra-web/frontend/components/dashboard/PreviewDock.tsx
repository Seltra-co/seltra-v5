'use client'

import { Check, MessageCircle, MousePointer2, Pencil, Redo2, SquareDashedMousePointer, Type, Undo2 } from 'lucide-react'
import { motion } from 'framer-motion'
import { Dock, DockItem } from '@/components/ui/dock'
import { cn } from '@/lib/utils'

export type DockMode = 'idle' | 'select' | 'text' | 'annotate' | 'comment'

type Props = {
  mode: DockMode
  selectionCount: number
  /** Text edits made in the preview that have not been sent yet (Lovable batches them: nothing is sent until Send). */
  textChanges?: number
  onSendText?: () => void
  onClearText?: () => void
  commentsCount: number
  clickToAdd: boolean
  annotation: { canUndo: boolean; canRedo: boolean; hasStrokes: boolean }
  busy?: boolean
  onTool: (tool: Exclude<DockMode, 'idle'>) => void
  onClearSelection: () => void
  onUndo: () => void
  onRedo: () => void
  onClearAnnotation: () => void
  onDoneAnnotation: () => void
  onToggleClickToAdd: () => void
}

const TOOLS = [
  { id: 'select', label: 'Select elements', icon: SquareDashedMousePointer },
  { id: 'text', label: 'Edit text inline', icon: Type },
  { id: 'annotate', label: 'Annotate', icon: Pencil },
  { id: 'comment', label: 'Comments', icon: MessageCircle },
] as const

/**
 * The tools dock over the preview, shaped like Lovable's: four tools, and the dock changes shape for the tool in use
 * (a selection shows "1 selection · Clear", drawing shows undo / redo / Clear, comments show "Click to add").
 * Colours come from the theme (see .preview-dock in globals.css).
 */
export function PreviewDock({ mode, selectionCount, textChanges = 0, onSendText, onClearText, commentsCount, clickToAdd, annotation, busy, onTool, onClearSelection, onUndo, onRedo, onClearAnnotation, onDoneAnnotation, onToggleClickToAdd }: Props) {
  const pill = 'preview-dock absolute bottom-4 left-1/2 z-30 flex -translate-x-1/2 items-center gap-1 rounded-full p-1 text-[13px]'

  if (mode === 'annotate') {
    return <div className={pill} role="toolbar" aria-label="Annotation tools">
      <button type="button" onClick={() => onTool('annotate')} aria-pressed="true" aria-label="Stop drawing" className="grid h-8 w-8 place-items-center rounded-full"><Pencil className="h-4 w-4" /></button>
      <span className="px-1 font-medium">Annotation</span>
      <button type="button" onClick={onUndo} disabled={!annotation.canUndo} aria-label="Undo" className="grid h-8 w-8 place-items-center rounded-full"><Undo2 className="h-4 w-4" /></button>
      <button type="button" onClick={onRedo} disabled={!annotation.canRedo} aria-label="Redo" className="grid h-8 w-8 place-items-center rounded-full"><Redo2 className="h-4 w-4" /></button>
      <button type="button" onClick={onClearAnnotation} disabled={!annotation.hasStrokes} className="h-8 rounded-full px-3 font-medium">Clear</button>
      <button type="button" onClick={onDoneAnnotation} disabled={!annotation.hasStrokes || busy} className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[#16a34a] px-3 font-medium text-white hover:bg-[#15803d] disabled:opacity-40"><Check className="h-3.5 w-3.5" />Add to chat</button>
    </div>
  }

  if (mode === 'comment') {
    return <div className={pill} role="toolbar" aria-label="Comment tools">
      <button type="button" onClick={() => onTool('comment')} aria-pressed="true" aria-label="Stop commenting" className="grid h-8 w-8 place-items-center rounded-full"><MessageCircle className="h-4 w-4" /></button>
      <span className="px-1 font-medium">Comments{commentsCount ? ` · ${commentsCount}` : ''}</span>
      <button type="button" role="switch" aria-checked={clickToAdd} onClick={onToggleClickToAdd} className="flex h-8 items-center gap-2 rounded-full pl-2 pr-3 font-medium">
        <span className={cn('relative h-5 w-9 rounded-full transition-colors', clickToAdd ? 'bg-[#16a34a]' : 'bg-current/25')}><span className={cn('absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all', clickToAdd ? 'left-[18px]' : 'left-0.5')} /></span>
        Click to add
      </button>
    </div>
  }

  if (textChanges > 0) {
    return <div className={pill} role="toolbar" aria-label="Text changes">
      <button type="button" onClick={() => onTool('text')} aria-pressed={mode === 'text'} aria-label="Edit text inline" className="preview-dock-tile grid h-8 w-8 place-items-center rounded-full"><Type className="h-4 w-4" /></button>
      <span className="px-1 font-medium">{textChanges} text change{textChanges === 1 ? '' : 's'}</span>
      <button type="button" onClick={onClearText} className="h-8 rounded-full px-3 font-medium">Clear</button>
      <button type="button" onClick={onSendText} className="inline-flex h-8 items-center rounded-full bg-[#16a34a] px-3 font-medium text-white hover:bg-[#15803d]">Send</button>
    </div>
  }

  if (selectionCount > 0 && mode !== 'text') {
    return <div className={pill} role="toolbar" aria-label="Selection">
      <button type="button" onClick={() => onTool('select')} aria-pressed="true" aria-label="Select another element" className="grid h-8 w-8 place-items-center rounded-full"><MousePointer2 className="h-4 w-4" /></button>
      <span className="px-1 font-medium">{selectionCount} selection{selectionCount === 1 ? '' : 's'}</span>
      <button type="button" onClick={onClearSelection} className="h-8 rounded-full px-3 font-medium">Clear</button>
    </div>
  }

  // Idle: the macOS dock. The pill keeps its small resting size; the tool under the pointer rises out of it to 1.8x and
  // its neighbours spread apart, easing back with Magic UI's spring.
  return <Dock axis="x" size={32} magnification={56} distance={100} gap={4} centered className="preview-dock absolute bottom-4 left-1/2 z-30 h-10 -translate-x-1/2 items-end gap-1 rounded-full p-1" role="toolbar" aria-label="Preview tools">
    {TOOLS.map((tool) => <DockItem key={tool.id} className="group relative">
      <motion.button type="button" whileTap={{ scale: 0.9 }} onClick={() => onTool(tool.id)} aria-pressed={mode === tool.id} aria-label={tool.label} className="preview-dock-tile grid h-full w-full place-items-center rounded-full transition-colors"><tool.icon className="h-1/2 w-1/2" /></motion.button>
      <span role="tooltip" className="preview-dock-tip pointer-events-none absolute bottom-full left-1/2 mb-3 -translate-x-1/2 whitespace-nowrap rounded-md px-2 py-1 text-[11px] opacity-0 shadow-lg transition-opacity group-hover:opacity-100">{tool.label}</span>
    </DockItem>)}
  </Dock>
}
