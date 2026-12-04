import { PreviewBlurLoader } from '@/components/dashboard/PreviewBlurLoader'
import { cn } from '@/lib/utils'

/** Suggestions shown while the preview is not ready: a bold title and one helpful line each. */
export const PREVIEW_TIPS: ReadonlyArray<{ title: string; body: string }> = [
  { title: 'Keep your first version focused', body: 'Start with the one task your visitors care about most. You can add more pages later.' },
  { title: 'Point at what you want changed', body: 'Once the preview loads, use the pointer tool to click any element and tell Seltra what to adjust.' },
  { title: 'Clear calls to action', body: 'A single, obvious next step helps visitors know what to do.' },
  { title: 'Your answers shape the build', body: 'The choices you made in the questions guide the first version of your app.' },
  { title: 'Check every screen', body: 'Switch between phone, tablet and desktop in the preview toolbar to see each layout.' },
  { title: 'Publish when you are happy', body: 'When the preview looks right, publish it to get a link you can share.' },
]

export function WorkbenchPreviewSurface({ snapshotUrl, questionnaire, planReady, replay, tip, paused, dismissed, onPause, onDismiss, onTip, previewState, previewMessage, previewAttempt, onRetryPreview, onOpenLogs }: { snapshotUrl?: string; questionnaire: boolean; planReady: boolean; replay: boolean; tip: number; paused: boolean; dismissed: boolean; onPause: () => void; onDismiss: () => void; onTip: (index: number) => void; previewState?: 'building' | 'restoring' | 'failed' | 'ready'; previewMessage?: string; previewAttempt?: number; onRetryPreview?: () => void; onOpenLogs?: () => void }) {
  const tips = PREVIEW_TIPS
  // Reopening an existing app: paint its last screenshot at once (the live preview is starting behind it), so the
  // pane is never an empty skeleton. The skeleton ends exactly when the live app can paint.
  if (snapshotUrl && !questionnaire && !planReady && previewState !== 'failed') {
    // Same treatment as Lovable's reopen: the app itself, blurred, in the preview frame from the first paint, with
    // nothing on top of it. (Screen readers still get the status label.)
    return <div data-testid="preview-snapshot" className="relative h-full w-full overflow-hidden bg-[#141615]" role="status" aria-live="polite" aria-label="Your app is starting">
      <img src={snapshotUrl} alt="" aria-hidden="true" decoding="async" fetchPriority="high" className="h-full w-full scale-105 object-cover object-top blur-xl" />
      <div className="absolute inset-0 bg-black/10" />
    </div>
  }
  if (previewState === 'restoring' && !questionnaire && !planReady) return <div className="relative h-full w-full"><PreviewBlurLoader label="Restoring your preview…" /></div>
  return <div className="relative flex h-full flex-col items-center justify-center gap-5 bg-[#141615] px-6 text-center" role={questionnaire ? 'status' : undefined} aria-live={questionnaire ? 'polite' : undefined}>
    <div className="relative grid h-24 w-24 place-items-center"><img src="/assets/brand/mark.png" alt="Seltra" className="seltra-logo-animated relative z-10 h-16 w-16 object-contain" /></div>
    <div className="space-y-1.5">{!(replay && !questionnaire && !planReady && previewState !== 'failed' && previewState !== 'restoring' && !dismissed) && <p className="text-[15px] text-white/80">{previewState === 'failed' ? `Preview could not start${previewAttempt ? ` · ${previewAttempt} attempts` : ''}.` : previewState === 'restoring' ? `Restoring preview${previewAttempt ? ` · attempt ${previewAttempt}` : ''}` : questionnaire ? 'Waiting for you — answer in the chat to continue.' : planReady ? 'Your app plan is ready for review.' : replay ? 'Your preview is taking shape.' : 'Your app preview will appear here when it is ready.'}</p>}{previewState === 'failed' && <><p className="mx-auto max-w-md text-sm text-rose-100/65">{previewMessage || 'The preview failed to become ready.'}</p><div className="flex justify-center gap-2"><button type="button" onClick={onRetryPreview} className="rounded-lg bg-emerald-400 px-3 py-2 text-xs font-semibold text-[#082012]">Retry preview</button><button type="button" onClick={onOpenLogs} className="rounded-lg border border-white/15 px-3 py-2 text-xs text-white/65">Open logs</button></div></>}{!questionnaire && !planReady && previewState !== 'failed' && replay && !dismissed && <div className="flex flex-col items-center gap-3"><div key={tip} className="max-w-sm animate-in fade-in space-y-1"><p className="text-sm font-medium text-white/80">{tips[tip % tips.length].title}</p><p className="text-sm leading-5 text-white/45">{tips[tip % tips.length].body}</p></div><div className="flex flex-wrap items-center justify-center gap-2"><div className="flex items-center" aria-label="Preview tips">{tips.map((_, index) => <button key={index} type="button" onClick={() => onTip(index)} aria-label={`Show tip ${index + 1}`} className="grid h-6 place-items-center px-[3px] max-lg:h-10 max-lg:px-2"><span className={cn('block h-1.5 rounded-full transition-all', index === tip ? 'w-5 bg-emerald-400' : 'w-1.5 bg-white/25')} /></button>)}</div><button type="button" onClick={onPause} className="ml-1 text-xs text-white/45 hover:text-white max-lg:py-3">{paused ? 'Play tips' : 'Pause tips'}</button><button type="button" onClick={onDismiss} className="text-xs text-white/45 hover:text-white max-lg:py-3">Dismiss</button></div></div>}</div>
  </div>
}

export function ReplayPreviewMock() {
  return <div data-testid="replay-preview" className="flex h-full flex-col bg-[#f4f3ee] p-10 text-slate-900"><div className="text-sm font-semibold text-emerald-800">SELTRA / SERVICES</div><div className="mx-auto my-auto w-full max-w-lg"><p className="text-xs uppercase tracking-[.2em] text-emerald-700">Service catalog</p><h2 className="mt-3 text-4xl font-semibold">Services that move your business forward.</h2><div className="mt-8 grid grid-cols-2 gap-3">{['Starter', 'Growth', 'Team', 'Custom'].map((item) => <div key={item} className="rounded-xl border border-slate-200 bg-white p-4"><div className="font-semibold">{item}</div><div className="mt-2 text-sm text-slate-500">Clear service details and pricing</div></div>)}</div></div></div>
}
