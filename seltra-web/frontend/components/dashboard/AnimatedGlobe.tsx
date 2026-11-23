/** Globe icon whose meridian turns when an ancestor with `.globe-host` is hovered (see globals.css). */
export function AnimatedGlobe({ className }: { className?: string }) {
  return (
    <svg className={`globe-icon ${className ?? ''}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="10" />
      <path d="M2 12h20" />
      <path className="globe-meridian" d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20" />
    </svg>
  )
}
