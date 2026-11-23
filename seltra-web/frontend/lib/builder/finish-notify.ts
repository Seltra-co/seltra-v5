/**
 * "Tell me when Seltra finishes": an opt-in that reuses the dashboard's existing `notifyChat`
 * preference (the same switch as Settings > Enable notification). Nothing happens until the merchant
 * opts in; the browser permission prompt only appears after they click.
 */

type Store = Pick<Storage, 'getItem' | 'setItem'>

export const FINISH_NOTIFY_DISMISSED_KEY = 'seltra:finish-notify-dismissed'

export function dashboardPreferencesKey(userId?: string): string {
  return userId ? `seltra:dashboard-preferences:${userId}` : 'seltra:dashboard-preferences'
}

function readPrefs(store: Store, userId?: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(store.getItem(dashboardPreferencesKey(userId)) ?? '{}') as unknown
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

export function isFinishNotifyEnabled(store: Store, userId?: string): boolean {
  return readPrefs(store, userId).notifyChat === true
}

export function setFinishNotifyEnabled(store: Store, userId: string | undefined, enabled: boolean): void {
  store.setItem(dashboardPreferencesKey(userId), JSON.stringify({ ...readPrefs(store, userId), notifyChat: enabled }))
}

export function isFinishNotifyDismissed(store: Store): boolean {
  try { return store.getItem(FINISH_NOTIFY_DISMISSED_KEY) === '1' } catch { return false }
}

export function dismissFinishNotify(store: Store): void {
  try { store.setItem(FINISH_NOTIFY_DISMISSED_KEY, '1') } catch { /* private mode: the card just shows again */ }
}

export type OptInResult = 'enabled' | 'denied' | 'unsupported'

/** Ask for permission (a user gesture must have triggered this) and, if granted, turn the preference on. */
export async function enableFinishNotify(
  store: Store,
  userId: string | undefined,
  env: { Notification?: { permission: NotificationPermission; requestPermission: () => Promise<NotificationPermission> } },
): Promise<OptInResult> {
  const api = env.Notification
  if (!api) return 'unsupported'
  const permission = api.permission === 'granted' ? 'granted' : await api.requestPermission()
  if (permission !== 'granted') return 'denied'
  setFinishNotifyEnabled(store, userId, true)
  return 'enabled'
}

/** A short, soft two-note chime (E5 then A5). Silent where audio is unavailable or blocked. */
export function playFinishChime(): void {
  try {
    const Context = (window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext }).AudioContext
      ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!Context) return
    const context = new Context()
    const start = context.currentTime + 0.02
    ;[[659.25, 0], [880, 0.16]].forEach(([frequency, offset]) => {
      const oscillator = context.createOscillator()
      const gain = context.createGain()
      oscillator.type = 'sine'
      oscillator.frequency.value = frequency
      gain.gain.setValueAtTime(0.0001, start + offset)
      gain.gain.exponentialRampToValueAtTime(0.08, start + offset + 0.03)
      gain.gain.exponentialRampToValueAtTime(0.0001, start + offset + 0.5)
      oscillator.connect(gain).connect(context.destination)
      oscillator.start(start + offset)
      oscillator.stop(start + offset + 0.55)
    })
    window.setTimeout(() => { void context.close().catch(() => undefined) }, 1500)
  } catch {
    /* never let a sound failure affect the build UI */
  }
}

/** Called once when a build finishes: chime always (if opted in), desktop notification when the tab is in the background. */
export function notifyBuildFinished(store: Store, userId: string | undefined, appName: string): void {
  if (!isFinishNotifyEnabled(store, userId)) return
  playFinishChime()
  try {
    if (document.hidden && 'Notification' in window && Notification.permission === 'granted') {
      new Notification('Your build is ready', { body: `${appName || 'Your app'} is ready to preview.` })
    }
  } catch { /* ignore */ }
}
