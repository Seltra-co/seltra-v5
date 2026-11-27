'use client'

/**
 * The one loader for the preview pane: the app itself, blurred, with a small glass pill on top. It uses the last
 * screenshot when there is one, and otherwise a soft blur in the brand colour, so the pane is never a blank box.
 */
export function PreviewBlurLoader({ snapshotUrl, accent, label = 'Updating your preview…' }: { snapshotUrl?: string; accent?: string; label?: string }) {
  const color = /^#[0-9a-fA-F]{6}$/.test(accent ?? '') ? accent : '#c8a27a'
  return <div role="status" aria-live="polite" aria-label={label} className="absolute inset-0 grid place-items-center overflow-hidden bg-[#141615]">
    {snapshotUrl
      ? <img src={snapshotUrl} alt="" aria-hidden="true" decoding="async" className="absolute inset-0 h-full w-full scale-105 object-cover object-top blur-xl" />
      : <div aria-hidden="true" className="absolute inset-0 scale-110 blur-2xl motion-safe:animate-pulse" style={{ background: `radial-gradient(60% 50% at 30% 25%, ${color}66, transparent 70%), radial-gradient(55% 45% at 75% 70%, ${color}40, transparent 70%)` }} />}
    <span className="relative flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-3 py-1.5 text-[13px] text-white/80 shadow-lg backdrop-blur-md"><span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white/25 border-t-white/80 motion-reduce:animate-none" />{label}</span>
  </div>
}
