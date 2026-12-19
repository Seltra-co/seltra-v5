//seltra-web/frontend/app/(dashboard)/dashboard/page.tsx
'use client'
import { createContext, memo, useContext, useEffect, useRef, useState, useCallback, useMemo } from 'react'
import { DeleteStoreDialog } from '@/components/dashboard/DeleteStoreDialog'
import { conversationTitle, quickAnswer } from '@/lib/quick-answers'
import { creditsLeft, creditsUsed } from '@/lib/credits-view'
import { routeMode } from '@/lib/prompt-intent'
import { chosenStoreNameFrom, slugifyStoreName } from '@/lib/store-name'
import { createPortal } from 'react-dom'
import { flushSync } from 'react-dom'
import { isPhone, phoneTransition, usePhoneMotion } from '@/lib/phone-motion'
import { installReloadDiagnostic } from '@/lib/reload-diagnostic'
import { useRouter } from 'next/navigation'
import { useTheme } from 'next-themes'
import Image from 'next/image'
import {
  Send, Plus, LogOut, Package, BarChart3, Home, ArrowUp, ArrowDown, Minus,
  Store as StoreIcon, ShoppingBag, Users, Mail,
  ChevronLeft, ChevronRight,
  TrendingUp, Wallet, Menu, X, Trash2, Copy,
  Sparkles, ArrowRight, Megaphone, Paperclip, Image as ImageIcon, Figma, Wrench, ListTodo, Check,
  Bell, CreditCard, ShieldCheck, CheckCheck, Settings, Workflow, Shield, AlertTriangle, Sun, Moon, Laptop,
  FileText, UserCircle, HelpCircle, Globe, Globe2, Download,
  Eye, Pencil, Mic, ChevronDown, PanelLeft, Search, UserRound, RefreshCw, Tablet, LayoutGrid,
  MoreHorizontal, Expand, MessageSquare, Monitor, Smartphone, Asterisk, Circle, Loader2, CheckCircle2, MousePointer2, ExternalLink, Type, Terminal,
} from 'lucide-react'
import { toast } from 'sonner'
import { useMerchantActivityTick } from '@/lib/use-merchant-activity'
import { directionRequest } from '@/lib/plan/directions-flow'
import { conversationStoreId, preferThread, rememberConversationStore, replyCanUndo, type ThreadMode } from '@/lib/conversation-memory'
import { DirectionCards } from '@/components/plan/DirectionCards'
import { motion, AnimatePresence } from 'framer-motion'
import { Aurora } from '@/components/marketing/Aurora'
import { TypewriterPlaceholder } from '@/components/marketing/TypewriterPlaceholder'
import { cn, formatAmount } from '@/lib/utils'
import { setDashboardLanguage, translateDashboardText, useDashboardLanguage } from '@/lib/dashboard-locale'
import { ThinkingOrb } from 'thinking-orbs'
import { Button } from '@/components/ui/button'
import { CreditsLimitCard } from '@/components/dashboard/CreditsLimitCard'
import { ModelQueueNotice } from '@/components/dashboard/ModelQueueNotice'
import { InvoiceSentNotice, type InvoiceSentNoticeData } from '@/components/dashboard/InvoiceSentNotice'
import { shrinkImage } from '@/lib/builder/image-resize'
import { voiceErrorMessage } from '@/lib/builder/voice-errors'
import { CommunityCard, CommunityModal, PerkCard } from '@/components/dashboard/CommunityCard'
import { BottomSheet } from '@/components/dashboard/BottomSheet'
import { discardQueuedPrompt, queuePrompt, takeQueuedPrompt } from '@/lib/offline-queue'
import { Skel, SkelGroup } from '@/components/ui/skeleton'
import { LogoutConfirm } from '@/components/dashboard/LogoutConfirm'
import { BillingStatusCard, CustomDomainsPanel, ProCheckoutReview, useCheckoutReturn } from '@/components/dashboard/BillingFlows'
import type { StoreData } from '@/components/storefront/StorefrontPreview'
import { AgentBuildStream, type BuildProgress } from '@/components/storefront/AgentBuildStream'
import { useStore } from '@/context/StoreContext'
import { useWorkspace } from '@/context/WorkspaceContext'
import { CoreClient, type CoreSession } from '@/lib/core/client'
import { waitForPreview } from '@/lib/core/preview-probe.mjs'
import { terminalCoreFailure } from '@/lib/core/core-run-terminal.mjs'
import { isPriorityRunEvent } from '@/lib/core/run-event-priority.mjs'
import { CoreEvents } from '@/lib/core/events'
import { builderSessionError } from '@/lib/core/core-connection-errors.mjs'
import { isKnownCoreChannel, planUpdateText, projectCoreEvent, withPlanText } from '@/lib/core/core-event.mjs'
import { coreFrameActivity, mergeCoreActivity, type CoreActivity } from '@/lib/core/core-activity'
import { isSilentCoreChannel } from '@/lib/core/core-silent-channels.mjs'
import { isSourceTelemetryEvent } from '@/lib/core/core-source-evidence.mjs'
import { clampRunPayload, clampUtf8Text } from '@/lib/core/run-payload.mjs'
import { projectBlueprintAssetManifest } from '@/lib/workbench/blueprint-asset-manifest.mjs'
import { CORE_NO_RESPONSE_DEFAULT_HARD_CAP_MS, CORE_NO_RESPONSE_IDLE_MS, getCoreWatchdogDecision, shouldArmCoreWatchdog } from '@/lib/core/core-watchdog.mjs'
import { enqueueBrowserQaEvent, previewOverlayTransition, takePendingBrowserQaEvents } from '@/lib/core/preview-qa'
import { hasUnfinishedRunTodos, latestRunTodoSnapshot, projectTodoStatuses, runTodoOutcome, type CoreTodoRunOutcome, type CoreTodoStatus, type PersistedRunEvent } from '@/lib/builder/core-todos'
import { takePendingBuild } from '@/lib/builder/pending'
import { ATTACHMENT_REFUSED_REPLY, attachmentRefusalText, quickAttachmentRefusal } from '@/lib/builder/attachment-refusal'
import { FIGMA_CONTEXT_MARKER, FIGMA_IMPORT_ENABLED, figmaDesignContext, figmaThumbnail, isDesignBuildPrompt, sliceDesignPreview, FIGMA_STATUS_PATH, connectFigma, figmaDesignName, isFigmaOnlyPrompt, openFigmaPopup, previewFile, stripFigmaContext, withFigmaContext, type FigmaImportItem, type FigmaStatus } from '@/lib/builder/figma-connect'
import { proseOf, storedReply, unshownReply } from '@/lib/workbench/stored-reply'
import { followsStream } from '@/lib/workbench/chat-follow'
import { adoptRestoredThread } from '@/lib/workbench/restored-thread'
import { ConversationActions } from '@/components/dashboard/ConversationActions'
import { CreditsStrip } from '@/components/dashboard/CreditsStrip'
import { AccountMenu, AccountMenuContext } from '@/components/dashboard/AccountMenu'
import { captureHeroAtDesktopWidth } from '@/lib/builder/hero-capture'
import { heroCaptureNeeded, isBlankCapture } from '@/lib/builder/hero-quality'
import { FigmaImportCard } from '@/components/dashboard/FigmaImportCard'
import { isRunSilent, latestTurnFinishedAt } from '@/lib/builder/run-silence'
import { decideRunCompletion } from '@/lib/core/run-completion.mjs'
import { DASHBOARD_NAVIGATE_EVENT, NotificationPanel, NotificationsPage, type NotificationItem } from '@/components/dashboard/notifications'
import { TRANSACTION_COLUMNS, TransactionRow, type Transaction } from '@/components/dashboard/TransactionRow'
import { ShareStoreDialog } from '@/components/dashboard/ShareStoreDialog'
import { clearTabData, markTabDataStale, prefetchTabData, setTabDataScope, updateTabData, useCachedData } from '@/lib/tab-data'
import { CREDITS_TTL_MS, STORE_LIST_TTL_MS, cacheKey, clearDashboardCache, dedupe, readCache, writeCache } from '@/lib/dashboard-cache'
import { persistWithRetry } from '@/lib/builder/persist-retry'
import { notifyBuildFinished, notifyBuildNeedsAttention, notificationPermission, sendTestNotification } from '@/lib/builder/finish-notify'
import { FinishNotifyCard } from '@/components/dashboard/FinishNotifyCard'
import { useRunEventStream } from '@/lib/run-activity/use-run-event-stream'
import { fetchSeltraAuthMe, fetchWithSeltraAuth } from '@/lib/auth-session'
import { Dock, DockItem } from '@/components/ui/dock'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { PreviewDock } from '@/components/dashboard/PreviewDock'
import { AnnotationLayer, drawStrokes, type AnnotationStroke } from '@/components/dashboard/AnnotationLayer'
import { PublishPanel } from '@/components/dashboard/PublishPanel'
import { hasPublishableVersion } from '@/lib/builder/publishable'
import { plainFailureMessage } from '@/lib/run-activity/tool-presentation.mjs'
import { OtpInput, type OtpResult } from '@/components/ui/otp-input'
import { CommerceActionCard, type CommerceAction } from '@/components/dashboard/CommerceActionCard'
import { CoreAgentMessage, CoreQuestionnaireCard, CoreTodoProgress, FinishedBuildingCard, type CoreBlueprint, type CoreQuestion, type CoreQuestionnaire, type CoreTodo } from '@/components/dashboard/CoreAgentMessage'
import { AdvancedBuildSettingsPanel, BuildAgentPermissionsPanel, CORE_ADVANCED_SETTINGS_KEY, CORE_AGENT_CONSENTS_KEY, CORE_AGENT_TOOLS_CACHE_KEY, type CoreAgentTool, type CoreSettingsApi, type AgentToolConsent, type WebAdvancedSettings } from '@/components/dashboard/CoreSettingsPanels'
import { AgentStream, LiveStatusLine, type StreamMeta } from '@/components/dashboard/AgentStream'
import { PreviewBlurLoader } from '@/components/dashboard/PreviewBlurLoader'
import { RunNotices, useRunMeta } from '@/components/dashboard/RunNotices'
import { parseMessage } from '@/components/dashboard/CoreAgentMessage'
import { imageStepStatus, planStream, suggestionChips, type RawBlock } from '@/lib/run-activity/stream-model'
import { decodeEntities } from '@/lib/run-activity/tool-presentation.mjs'
import { WorkbenchPreviewDock } from '@/components/dashboard/WorkbenchPreviewDock'
import { PREVIEW_TIPS, ReplayPreviewMock, WorkbenchPreviewSurface } from '@/components/dashboard/WorkbenchPreviewSurface'
import { AnimatedGlobe } from '@/components/dashboard/AnimatedGlobe'
import { LottieIcon } from '@/components/dashboard/LottieIcon'
import { CURRENT_ANNOUNCEMENT_VERSION, WHATS_NEW } from './config/whats-new'
import { getGreeting } from '@/lib/greetings'
import { safeDate, safeISOString } from '@/lib/safe-date'
import { playCompletionTone, unlockCompletionTone } from '@/lib/completion-tone'
import { DEV_STREAM_REPLAY, beginWorkbenchCapture, captureWorkbenchEvent, dispatchWorkbench, getWorkbenchReplayFrames, queueWorkbenchTokenText, replayWorkbench, useWorkbenchState } from '@/lib/workbench/stream-store'
import { projectAssistantOpeningText, projectAssistantStreamText, projectCoreConversationMessage } from '@/lib/workbench/assistant-stream'
import { blueprintPhotoSlots, generateBlueprintPhotoAssetsParallel, generatedAssetMarkup } from '@/lib/workbench/blueprint-assets'
import { consentCopy, isRoutineBuildTool } from '@/lib/workbench/core-consent'

const CORE_NO_RESPONSE_HARD_CAP_MS = (() => {
  const configured = process.env.NEXT_PUBLIC_CORE_NO_RESPONSE_HARD_CAP_MS
  if (configured === undefined || configured.trim() === '') {
    return CORE_NO_RESPONSE_DEFAULT_HARD_CAP_MS
  }
  const value = Number(configured)
  if (Number.isSafeInteger(value) && value >= CORE_NO_RESPONSE_IDLE_MS) {
    return value
  }
  console.warn('[agent-stream] Invalid CORE_NO_RESPONSE hard cap; using the 120-second default.')
  return CORE_NO_RESPONSE_DEFAULT_HARD_CAP_MS
})()

// Use the Next.js same-origin proxy in development and production. Direct
// cross-origin calls bypass the proxy and fail CORS before reaching the API.
const API_BASE = ''
const ROOT_DOMAIN = process.env.NEXT_PUBLIC_ROOT_DOMAIN ?? 'seltra.co'
const CORE_RUNTIME_CONNECTION_TIMEOUT_MS = 10 * 60_000
const FF_PUBLISH = process.env.NEXT_PUBLIC_FF_PUBLISH === 'true'
const NEW_USER_PLACEHOLDERS = [
  'Ask Seltra to build a skincare brand…',
  'Ask Seltra to build a bakery storefront…',
  'Ask Seltra to create a sustainable fashion store…',
]

const DEV_PREVIEW = process.env.NODE_ENV === 'development'

const DEV_PREVIEW_STORES: StoreData[] = [
  { id: 'preview-pay-mirror', name: 'Seltra Pay Mirror', slug: 'seltra-pay-mirror', heroSource: '/seltra/dashboard-storefront.png' },
  { id: 'preview-deyogo', name: 'De-Yogo Bar Boost', slug: 'de-yogo-bar-boost', heroSource: '/seltra/deyogo-bar.jpg' },
  { id: 'preview-deyogo-2', name: 'De-Yogo Bar Boost', slug: 'de-yogo-bar', heroSource: '/seltra/deyogo-bar.jpg' },
]

/** Most files one prompt may carry (brief: max 3 at this stage). Core enforces it too (SELTRA_MAX_PROMPT_ATTACHMENTS). */
const MAX_PROMPT_ATTACHMENTS = 3

const promptFileKey = (file: File) => `${file.name}:${file.size}:${file.lastModified}`

/** Adds files to the prompt, skipping duplicates and keeping at most MAX_PROMPT_ATTACHMENTS. */
// Refused up front for a fast answer; Core re-checks every file's real contents (attachment_safety.ts).
const BLOCKED_PROMPT_FILE = /\.(exe|dll|com|scr|msi|bat|cmd|ps1|vbs|vbe|wsf|hta|jar|apk|dmg|pkg|lnk|reg|iso|docm|xlsm|pptm|doc|xls|ppt|rar|7z)$/i

function mergePromptFiles(current: File[], incoming: File[]): File[] {
  const blocked = incoming.filter((file) => BLOCKED_PROMPT_FILE.test(file.name))
  if (blocked.length) {
    toast.error(/\.(doc|xls|ppt)$/i.test(blocked[0].name)
      ? `${blocked[0].name}: old Office formats can hide macros. Save it as .docx, .xlsx or .pptx (or PDF) and attach it again.`
      : `${blocked[0].name} can't be attached: programs, scripts, macro files and .rar/.7z archives aren't allowed.`)
    incoming = incoming.filter((file) => !blocked.includes(file))
  }
  // Say so on attach, not after pressing send. Images are shrunk before sending, so they are not judged here.
  const tooBig = incoming.find((file) => !file.type.startsWith('image/') && file.size > (/[.]pdf$/i.test(file.name) ? 5 : 6) * 1024 * 1024)
  if (tooBig) {
    toast.error(`${tooBig.name} is too large to attach. Use a PDF under 5 MB or another file under 6 MB.`)
    incoming = incoming.filter((file) => file !== tooBig)
  }
  const seen = new Set(current.map(promptFileKey))
  const added = incoming.filter((file) => { const key = promptFileKey(file); if (seen.has(key)) return false; seen.add(key); return true })
  const room = Math.max(0, MAX_PROMPT_ATTACHMENTS - current.length)
  if (added.length > room) toast.message(`You can attach up to ${MAX_PROMPT_ATTACHMENTS} files to one message.${room ? ` Only the first ${room} ${room === 1 ? 'was' : 'were'} added.` : ' Remove one to add another.'}`)
  return room && added.length ? [...current, ...added.slice(0, room)] : current
}

/** Files from a paste or drop event; text-only pastes return none so normal typing is untouched. */
function filesFromTransfer(data: DataTransfer | null): File[] {
  if (!data) return []
  const files = Array.from(data.files ?? [])
  if (files.length) return files
  return Array.from(data.items ?? []).filter((item) => item.kind === 'file').map((item) => item.getAsFile()).filter((file): file is File => !!file)
}

/** Hands pasted or dropped files to the Core composer, which applies the attachment limit. */
function stagePromptFiles(files: File[], open?: (mode: 'files') => void) {
  if (!files.length || !open) return false
  ;(window as Window & { __seltraBuilderFiles?: File[] }).__seltraBuilderFiles = files
  open('files')
  return true
}

function getToken()  { return typeof window !== 'undefined' ? localStorage.getItem('seltra:token') : null }
function getUser()   { try { const r = localStorage.getItem('seltra:user'); return r ? JSON.parse(r) : null } catch { return null } }

function getSafeErrorDetails(error: unknown) {
  const details: { errorClass: string; errorCode?: string; errorKind?: string; status?: number; errorMessage?: string } = {
    errorClass: error instanceof Error ? error.name : typeof error,
  }
  if (typeof error !== 'object' || error === null) return details
  if ('code' in error && typeof error.code === 'string') details.errorCode = error.code
  if ('kind' in error && typeof error.kind === 'string') details.errorKind = error.kind
  if ('status' in error && typeof error.status === 'number') details.status = error.status
  if (error instanceof Error) {
    details.errorMessage = error.message
      .replace(/https?:\/\/[^\s)]+/gi, '[url]')
      .replace(/\bBearer\s+[^\s]+/gi, 'Bearer [redacted]')
      .replace(/\b((?:[A-Za-z0-9_-]*token|secret|api[_-]?key|authorization))\s*[:=]\s*[^,\s&]+/gi, '$1=[redacted]')
      .replace(/[\r\n\t]+/g, ' ')
      .slice(0, 200)
  }
  return details
}

function rememberRecentStore(store: StoreData) {
  if (typeof window === 'undefined') return
  const id = store.id ?? store.slug
  const current = readRecentStoreIds().filter((item) => item !== id)
  localStorage.setItem('seltra:recent_store_ids', JSON.stringify([id, ...current].slice(0, 12)))
  try {
    const views = readRecentStoreViews()
    const kept = Object.fromEntries([id, ...current].slice(0, 12).filter((key) => key === id || views[key]).map((key) => [key, key === id ? new Date().toISOString() : views[key]]))
    localStorage.setItem('seltra:recent_store_views', JSON.stringify(kept))
  } catch {
    // A full or blocked storage only loses the "Viewed" time; the recents order above is already saved.
  }
}

/** When this browser last opened each project (id or slug -> ISO time). */
function readRecentStoreViews(): Record<string, string> {
  if (typeof window === 'undefined') return {}
  try {
    const parsed = JSON.parse(localStorage.getItem('seltra:recent_store_views') ?? '{}')
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === 'string'))
      : {}
  } catch {
    return {}
  }
}

function readRecentStoreIds() {
  if (typeof window === 'undefined') return [] as string[]
  try {
    const parsed = JSON.parse(localStorage.getItem('seltra:recent_store_ids') ?? '[]')
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : []
  } catch {
    return [] as string[]
  }
}

function readPreferredStoreId() {
  if (typeof window === 'undefined') return ''
  try {
    const stored = JSON.parse(localStorage.getItem('seltra:active_store') ?? 'null') as StoreData | null
    return stored?.id || stored?.slug || ''
  } catch {
    return ''
  }
}

function imageUrl(value?: string | null) {
  if (!value) return ''
  return /^https?:\/\//.test(value) || value.startsWith('/') ? value : ''
}

/** "Edited 12 minutes ago", "Viewed 3 hours ago", "Edited yesterday", "Viewed Nov 29, 2026". */
function activityLabel(verb: 'Edited' | 'Viewed', iso?: string, now = Date.now()) {
  const date = safeDate(iso)
  if (!date) return ''
  const seconds = Math.max(0, Math.floor((now - date.getTime()) / 1000))
  const minutes = Math.floor(seconds / 60)
  const hours = Math.floor(minutes / 60)
  const startOfToday = new Date(now)
  startOfToday.setHours(0, 0, 0, 0)
  const calendarDays = Math.ceil((startOfToday.getTime() - date.getTime()) / 86_400_000)
  if (minutes < 1) return `${verb} just now`
  if (minutes < 60) return `${verb} ${minutes} minute${minutes === 1 ? '' : 's'} ago`
  if (hours < 24 && calendarDays <= 0) return `${verb} ${hours} hour${hours === 1 ? '' : 's'} ago`
  if (calendarDays <= 1) return `${verb} yesterday`
  if (calendarDays < 7) return `${verb} ${calendarDays} days ago`
  return `${verb} ${date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}`
}

function editedLabel(iso?: string, now?: number) {
  return activityLabel('Edited', iso, now)
}

function clearAuth() {
  ['seltra:token','seltra:user','seltra:active_store'].forEach((k) => localStorage.removeItem(k))
  window.dispatchEvent(new Event('seltra:auth-expired'))
}
function notifyWhenBackgrounded(title: string, body: string, preference: 'notifyChat' | 'responseAlerts') {
  if (!document.hidden || !('Notification' in window) || Notification.permission !== 'granted') return
  try {
    const user = getUser() as { id?: string } | null
    const key = user?.id ? `seltra:dashboard-preferences:${user.id}` : 'seltra:dashboard-preferences'
    const prefs = JSON.parse(localStorage.getItem(key) ?? '{}') as { notifyChat?: boolean; appearance?: { responseAlerts?: boolean } }
    const enabled = preference === 'notifyChat' ? prefs.notifyChat : prefs.appearance?.responseAlerts
    if (enabled) new Notification(title, { body })
  } catch {
    return
  }
}
async function apiFetch<T>(path: string, opts: RequestInit = {}): Promise<{ data: T | null; error: string | null; aborted?: boolean; status?: number }> {
  const token = getToken()
  const headers: Record<string, string> = { 'Content-Type': 'application/json', ...(opts.headers as Record<string, string> ?? {}) }
  if (token) headers['Authorization'] = `Bearer ${token}`
  try {
    const res  = await fetchWithSeltraAuth(`${API_BASE}${path}`, { ...opts, headers })
    const json = await res.json().catch(() => ({}))
    if (!res.ok) { if (res.status === 401) clearAuth(); return { data: null, error: json?.message ?? `HTTP ${res.status}`, status: res.status } }
    if (opts.method && opts.method !== 'GET') markTabDataStale()
    return { data: json as T, error: null }
  } catch (e) {
    if (e instanceof Error && e.name === 'AbortError') return { data: null, error: null, aborted: true }
    return { data: null, error: e instanceof Error ? e.message : 'Network error' }
  }
}

const storeListRequests = new Map<string, ReturnType<typeof apiFetch<StoreData[]>>>()

function fetchStoreList() {
  const token = getToken()
  if (!token) return apiFetch<StoreData[]>('/api/v5/seltra/store')
  const existing = storeListRequests.get(token)
  if (existing) return existing
  const request = apiFetch<StoreData[]>('/api/v5/seltra/store').finally(() => {
    if (storeListRequests.get(token) === request) {
      storeListRequests.delete(token)
    }
  })
  storeListRequests.set(token, request)
  return request
}

// Page data is cached outside the pages (lib/tab-data), so a page paints at once and is only redrawn when an answer differs.
function useTabData<T>(path: string | null, tick = 0) {
  setTabDataScope(getUser()?.id as string | undefined)
  return useCachedData<T>(path, apiFetch, tick)
}

/** One place for the pages' request addresses, so the pages and the background preload always ask for the same thing. */
const storeQuery = (tenantId: string) => encodeURIComponent(tenantId)
const tabPaths = {
  orders: (tenantId: string | undefined, page: number, perPage: number) => `/api/v5/orders?page=${page}&perPage=${perPage}${tenantId ? `&tenantId=${storeQuery(tenantId)}` : ''}`,
  sales: (tenantId: string, page: number, range: string) => `/api/v5/payment/sales?tenantId=${storeQuery(tenantId)}&page=${page}&perPage=8&range=${range}`,
  ledger: (tenantId: string | undefined, page: number) => `/api/v5/payment/ledger?page=${page}&perPage=8${tenantId ? `&tenantId=${storeQuery(tenantId)}` : ''}`,
  products: (tenantId: string, page: number, perPage: number, search = '', status = 'all') => `/api/v5/seltra/store/${storeQuery(tenantId)}/products?page=${page}&perPage=${perPage}${search ? `&q=${encodeURIComponent(search)}` : ''}${status !== 'all' ? `&status=${status}` : ''}`,
  invoices: (tenantId: string, page: number) => `/api/v5/invoices?tenantId=${storeQuery(tenantId)}&page=${page}&perPage=6`,
  customers: (tenantId: string, page: number) => `/api/v5/payment/customers?tenantId=${storeQuery(tenantId)}&page=${page}&perPage=8`,
  visits: (tenantId: string, days: number) => `/api/v5/seltra/store/${storeQuery(tenantId)}/visits?days=${days}`,
}

type InsightsRange = '7d' | '30d' | '90d' | '6m' | '12m' | 'all'
type InsightSuggestion = { id: string; title: string; detail: string; tone: 'good' | 'attention' | 'info'; action?: { label: string; tab: string; url?: string } }
type InsightsOverview = {
  range: InsightsRange
  revenue: { today: number; yesterday: number; todayChangePct: number | null; period: number; previous: number; changePct: number | null; gross: number; seltraFees: number; allTime: number }
  orders: { paid: number; previous: number; changePct: number | null; today: number; yesterday: number; todayChangePct: number | null; averageValue: number; toFulfil: number; awaitingPayment: number; invoicesDue: number; byStatus: Record<string, number> }
  customers: { total: number; newInPeriod: number; changePct: number | null; marketingOptIn: number }
  series: Array<{ date: string; revenue: number; orders: number }>
  seriesUnit: 'day' | 'month'
  topProducts: Array<{ name: string; units: number; revenue: number }>
  ledgerBalance: number
  payoutReady: boolean
  productCount: number
  suggestions: InsightSuggestion[]
}
const insightsPath = (tenantId: string | undefined, range: InsightsRange) => tenantId ? `/api/v5/insights/overview?tenantId=${encodeURIComponent(tenantId)}&range=${range}` : null
const seriesPoints = (overview: InsightsOverview | null) => (overview?.series ?? []).map((point) => ({
  label: overview?.seriesUnit === 'month'
    ? new Date(`${point.date}-01T00:00:00Z`).toLocaleDateString(undefined, { month: 'short', year: '2-digit', timeZone: 'UTC' })
    : new Date(`${point.date}T00:00:00Z`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' }),
  value: point.revenue,
}))

function storefrontUrl(store: StoreData | null): string {
  if (!store) return ''
  return `https://${store.slug}.${ROOT_DOMAIN}`
}

/** "/" is the homepage; "/custom-cakes" reads "Custom Cakes". */
function routeLabel(path: string): string {
  if (!path || path === '/') return 'Homepage'
  const last = path.split('/').filter(Boolean).pop() ?? ''
  const words = decodeURIComponent(last).replace(/[-_]+/g, ' ').trim()
  return words ? words.replace(/\b\w/g, (char) => char.toUpperCase()) : 'Homepage'
}

/** A profile field the merchant really filled in, not a placeholder. */
function usableProfileValue(value?: string | null) {
  const trimmed = value?.trim()
  if (!trimmed || /^(other|placeholder|unknown|n\/a)\b/i.test(trimmed) || /update during onboarding/i.test(trimmed)) return undefined
  return trimmed
}

/** The first planning question: keep the name they signed up with, or choose another. */
function storeNameQuestions(registered: string): CoreQuestionnaire['questions'] {
  return [
    { id: 'store_name', type: 'radio', question: `Use “${registered}” as your store name? It also becomes your web address.`, why: 'This is the name on your site, and the address people visit.', options: [`Yes, use ${registered}`, 'No, I want a different name'], required: false },
    { id: 'store_name_custom', type: 'text', question: 'If you want a different name, type it here', required: false, placeholder: 'Your store name', showWhen: { id: 'store_name', equals: 'No, I want a different name' } },
  ] as CoreQuestionnaire['questions']
}

function deterministicProjectName(input: string): string {
  // A design sent without words is named after the Figma file, never after Seltra's own instruction.
  if (isFigmaOnlyPrompt(input)) return figmaDesignName(input) || 'Figma Design Project'
  const prompt = input.split(FIGMA_CONTEXT_MARKER)[0].trim()
  // Prefer the business name the merchant wrote: "called X", "named X", or the capitalised words after "for".
  const word = String.raw`[A-Z][\p{L}\p{N}'’-]*`
  const phrase = String.raw`${word}(?:\s+(?:&|and|of|the)\s+${word}|\s+${word}){0,3}`
  const named = prompt.match(new RegExp(String.raw`\b(?:called|named)\s+(${phrase})`, 'u')) ?? prompt.match(new RegExp(String.raw`\bfor\s+(?:the\s+)?(${phrase})`, 'u'))
  if (named?.[1]) return named[1].trim()
  // With a design attached, the design names the project, not words like "build this from my Figma".
  if (input.includes(FIGMA_CONTEXT_MARKER)) return figmaDesignName(input) || 'Figma Design Project'
  const ignored = new Set(['build', 'create', 'make', 'design', 'develop', 'simple', 'a', 'an', 'the', 'for', 'with', 'of', 'my', 'me', 'please', 'website', 'web', 'and', 'or', 'online', 'store', 'shop', 'site', 'app', 'to', 'that', 'i', 'want', 'need'])
  const words = prompt.match(/[\p{L}\p{N}]+/gu) ?? []
  const useful = words.filter((word) => !ignored.has(word.toLowerCase())).slice(0, 3)
  const title = useful.map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()).join(' ')
  return title ? `${title} Project` : 'New Project'
}

/** A chat or a plan is titled by the question; only a build gets a project name. */
function nameForMode(input: string, mode?: string): string {
  return mode === 'chat' || mode === 'plan' ? conversationTitle(input) : deterministicProjectName(input)
}

const money = (value: string | number | null | undefined, currency = 'GHS') =>
  `${currency} ${formatAmount(value)}`

function shortOrderRef(ref?: string | null) {
  if (!ref) return '—'
  const clean = String(ref).replace(/^#/, '')
  const parts = clean.split('_')
  const tail = parts[parts.length - 1] || clean
  return `#${tail.slice(-8)}`
}

const statusClass = (status: string) => {
  if (/paid|delivered|complete|sent/i.test(status)) return 'border-emerald-500/30 bg-emerald-500/10 text-emerald-500'
  if (/credit/i.test(status)) return 'border-emerald-500/30 bg-emerald-500/10 text-emerald-500'
  if (/debit/i.test(status)) return 'border-orange-500/30 bg-orange-500/10 text-orange-400'
  if (/cancel|failed|refund/i.test(status)) return 'border-red-500/30 bg-red-500/10 text-red-500'
  return 'border-yellow-500/30 bg-yellow-500/10 text-yellow-500'
}

const ORDER_STATUSES = ['pending', 'processing', 'shipped', 'delivered', 'cancelled', 'refunded']
const hasConfirmedPayment = (order: OrderRecord) => order.merchantAmount !== null && order.merchantAmount !== undefined
const storeIdOf = (store: StoreData | null) => store?.id ?? store?.slug

async function createConversation(title: string, signal?: AbortSignal, storeId?: string) {
  const { data, error, aborted } = await apiFetch<Conversation>('/api/v5/conversations', {
    method: 'POST',
    body: JSON.stringify({ title: title.slice(0, 60) || 'New store', ...(storeId ? { storeId } : {}) }),
    signal,
  })
  return { data, error, aborted }
}

async function saveMessage(conversationId: string | undefined, role: 'user' | 'assistant', content: string, mode?: ThreadMode) {
  if (!conversationId) return
  await apiFetch<MessageRecord>(`/api/v5/conversations/${encodeURIComponent(conversationId)}/messages`, {
    method: 'POST',
    body: JSON.stringify({ role, content: clampUtf8Text(role === 'assistant' ? storedReply(content) : content, 28_000), ...(mode ? { mode } : {}) }),
  })
}

/** Older conversations were saved without their store; the first prompt sent in one with a store open links it. */
function linkConversationStore(conversationId: string, storeId: string) {
  rememberConversationStore(conversationId, storeId)
  void apiFetch(`/api/v5/conversations/${encodeURIComponent(conversationId)}/store`, { method: 'PATCH', body: JSON.stringify({ storeId }) })
}

function threadFromRecords(records: MessageRecord[] | null | undefined): Array<Msg & { role: 'user' | 'assistant' }> {
  return (records ?? []).flatMap((message) => {
    const content = projectCoreConversationMessage(message.role, message.content)
    return content ? [{ role: message.role, content, createdAt: message.created_at, ...(message.mode ? { mode: message.mode } : {}) }] : []
  })
}

async function compressImage(file: File, maxPx = 1200, quality = 0.82): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new window.Image()
    const objectUrl = URL.createObjectURL(file)
    img.onload = () => {
      URL.revokeObjectURL(objectUrl)
      const scale = Math.min(1, maxPx / Math.max(img.width, img.height))
      const w = Math.round(img.width * scale)
      const h = Math.round(img.height * scale)
      const canvas = document.createElement('canvas')
      canvas.width = w
      canvas.height = h
      const ctx = canvas.getContext('2d')!
      ctx.drawImage(img, 0, 0, w, h)
      // Always output as JPEG for consistent compression
      const dataUrl = canvas.toDataURL('image/jpeg', quality)
      resolve(dataUrl.split(',')[1]) // return only the base64 part
    }
    img.onerror = reject
    img.src = objectUrl
  })
}

async function compressAgentImage(file: File, maxPx = 1200, quality = 0.82): Promise<{ base64: string; mimeType: string }> {
  return new Promise((resolve, reject) => {
    const img = new window.Image()
    const objectUrl = URL.createObjectURL(file)
    img.onload = () => {
      URL.revokeObjectURL(objectUrl)
      const scale = Math.min(1, maxPx / Math.max(img.width, img.height))
      const w = Math.round(img.width * scale)
      const h = Math.round(img.height * scale)
      const canvas = document.createElement('canvas')
      canvas.width = w
      canvas.height = h
      const ctx = canvas.getContext('2d')
      if (!ctx) {
        reject(new Error('Could not prepare image'))
        return
      }
      ctx.drawImage(img, 0, 0, w, h)
      const preferredMime = ['image/png', 'image/jpeg', 'image/webp'].includes(file.type) ? file.type : 'image/jpeg'
      const dataUrl = canvas.toDataURL(preferredMime, preferredMime === 'image/png' ? undefined : quality)
      const [meta, base64] = dataUrl.split(',')
      resolve({ base64, mimeType: meta.match(/^data:([^;]+)/)?.[1] ?? preferredMime })
    }
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl)
      reject(new Error('Could not load image'))
    }
    img.src = objectUrl
  })
}

async function uploadImageToCloudinary(file: File, storeId: string): Promise<string | null> {
  try {
    const { base64, mimeType } = await compressAgentImage(file)
    const tempProductId = `composer-${Date.now()}`
    const { data } = await apiFetch<{ url: string }>('/api/v5/seltra/upload/product-image', {
      method: 'POST',
      body: JSON.stringify({ storeId, productId: tempProductId, imageBase64: base64, mimeType }),
    })
    return data?.url ?? null
  } catch {
    return null
  }
}

const NAV_TABS = [
  { id: 'home',      label: 'Agent',     icon: UserRound  },
  { id: 'mission',   label: 'Dashboard', icon: Home       },
  { id: 'store',     label: 'Store',     icon: StoreIcon  },
  { id: 'orders',    label: 'Orders',    icon: ShoppingBag },
  { id: 'products',  label: 'Products',  icon: Package    },
  { id: 'invoices',  label: 'Invoices',  icon: FileText   },
  { id: 'sales',     label: 'Sales',     icon: TrendingUp },
  { id: 'payments',  label: 'Payments',  icon: Wallet     },
  { id: 'customers', label: 'Customers', icon: Users      },
  { id: 'analytics', label: 'Analytics', icon: BarChart3  },
  { id: 'marketing', label: 'Marketing', icon: Megaphone  },
]

type OrbState = 'working' | 'searching' | 'solving' | 'listening' | 'composing' | 'shaping'

interface ActivityStage {
  label: string
  orbState: OrbState
  minMs: number
  maxMs: number
}

const ACTIVITY_STAGES: ActivityStage[] = [
  { label: 'Thinking…',    orbState: 'listening', minMs: 1300, maxMs: 2100 },
  { label: 'Analyzing…',   orbState: 'searching', minMs: 1300, maxMs: 2100 },
  { label: 'Planning…',    orbState: 'shaping',   minMs: 1300, maxMs: 2100 },
  { label: 'Composing…',   orbState: 'composing', minMs: 1300, maxMs: 2100 },
  { label: 'Refactoring…', orbState: 'shaping',   minMs: 1300, maxMs: 2100 },
  { label: 'Refining…',    orbState: 'solving',   minMs: 1300, maxMs: 2100 },
  { label: 'Optimizing…',  orbState: 'working',   minMs: 1300, maxMs: 2100 },
  { label: 'Rendering…',   orbState: 'composing', minMs: 1300, maxMs: 2100 },
  { label: 'Validating…',  orbState: 'solving',   minMs: 1300, maxMs: 2100 },
  { label: 'Launching…',   orbState: 'working',   minMs: 1300, maxMs: 2100 },
]

const ACTIVITY_PHASE_RANGES = {
  waiting: { start: 0, end: 2 },
  streaming: { start: 3, end: 8 },
  building: { start: 0, end: 8 },
} as const

const BUILDING_PHASE_MULTIPLIER = 4

type ActivityPhase = 'waiting' | 'streaming' | 'building'

function deriveActivityStage(
  phase: ActivityPhase,
  tick: number,
  launchStarted: boolean,
): ActivityStage {
  if (phase === 'waiting' || phase === 'streaming') {
    return ACTIVITY_STAGES[0]
  }

  if (phase === 'building' && launchStarted) {
    return ACTIVITY_STAGES[9]
  }

  const range = ACTIVITY_PHASE_RANGES[phase]
  const count = range.end - range.start + 1
  if (phase === 'building') {
    return ACTIVITY_STAGES[range.start + (tick % count)]
  }
  const index = Math.min(range.start + tick, range.end)
  return ACTIVITY_STAGES[index]
}

function getActivityStageDuration(stage: ActivityStage, phase: ActivityPhase): number {
  const base = stage.minMs + Math.floor(Math.random() * (stage.maxMs - stage.minMs + 1))
  return phase === 'building' ? base * BUILDING_PHASE_MULTIPLIER : base
}

// ── Business Planner Agent types (mirrors backend/src/ai/agents/business-planner.agent.ts) ──
type PlannerQuestion = { id: string; question: string; why: string; options?: string[] }
type PlannerResult = { readyToBuild: boolean; questions: PlannerQuestion[]; inferredSummary: string; source?: 'model' | 'fallback'; enhancedBrief?: string }

type MessageAttachment = {
  type: 'image'
  url: string
  name?: string
}

type PendingAttachment = {
  type: 'image'
  name: string
  url?: string
  previewUrl: string
  uploading?: boolean
  error?: string
}

type VoiceRecognitionResult = { isFinal?: boolean; 0: { transcript: string } }
type VoiceRecognitionEvent = { resultIndex?: number; results: ArrayLike<VoiceRecognitionResult> }
type VoiceRecognitionLike = {
  lang: string; interimResults: boolean; continuous: boolean
  onresult: ((event: VoiceRecognitionEvent) => void) | null
  onerror: ((event: { error?: string }) => void) | null
  onend: (() => void) | null
  start: () => void; stop: () => void
}
type VoiceRecognitionConstructor = new () => VoiceRecognitionLike

const VOICE_RECORDING_MAX_MS = 115_000

/**
 * Voice input where the browser has no SpeechRecognition (Firefox, iOS Safari, in-app browsers):
 * records with MediaRecorder and transcribes on the server (POST /api/v5/builder/transcribe).
 * It implements the same interface as SpeechRecognition, so the composer code drives both alike.
 * There are no interim results; the transcript arrives as one final result after stop().
 */
class RecordedVoiceRecognition implements VoiceRecognitionLike {
  lang = 'en-US'; interimResults = false; continuous = true
  onresult: ((event: VoiceRecognitionEvent) => void) | null = null
  onerror: ((event: { error?: string }) => void) | null = null
  onend: (() => void) | null = null
  /** Settles once the recording has been transcribed (or failed, or was aborted). */
  done: Promise<void> = Promise.resolve()
  private recorder: MediaRecorder | null = null
  private stream: MediaStream | null = null
  private aborted = false
  private timer: ReturnType<typeof setTimeout> | null = null

  static supported() {
    return typeof window !== 'undefined' && typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia
  }

  start() {
    let settle: () => void = () => undefined
    this.done = new Promise<void>((resolve) => { settle = resolve })
    void (async () => {
      try {
        this.stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      } catch {
        this.onerror?.({ error: 'Allow microphone access to use voice input.' }); this.onend?.(); settle(); return
      }
      const mimeType = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].find((type) => MediaRecorder.isTypeSupported?.(type))
      const recorder = new MediaRecorder(this.stream, mimeType ? { mimeType, audioBitsPerSecond: 32_000 } : undefined)
      const chunks: Blob[] = []
      recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data) }
      recorder.onstop = async () => {
        if (this.timer) clearTimeout(this.timer)
        this.stream?.getTracks().forEach((track) => track.stop()); this.stream = null; this.recorder = null
        if (this.aborted || !chunks.length) { this.onend?.(); settle(); return }
        const blob = new Blob(chunks, { type: recorder.mimeType || mimeType || 'audio/webm' })
        try {
          const audio = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader()
            reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '')
            reader.onerror = () => reject(reader.error)
            reader.readAsDataURL(blob)
          })
          const language = (this.lang || navigator.language || 'en').slice(0, 2).toLowerCase()
          const { data, error } = await apiFetch<{ text: string }>('/api/v5/builder/transcribe', { method: 'POST', body: JSON.stringify({ audio, mimeType: blob.type, language }) })
          if (data?.text) this.onresult?.({ resultIndex: 0, results: [{ isFinal: true, 0: { transcript: data.text } }] })
          else this.onerror?.({ error: error || 'no-speech' })
        } catch {
          this.onerror?.({ error: 'We could not transcribe that recording. Try again, or type your message.' })
        }
        this.onend?.(); settle()
      }
      this.recorder = recorder
      recorder.start()
      this.timer = setTimeout(() => this.stop(), VOICE_RECORDING_MAX_MS)
    })()
  }

  stop() { if (this.recorder?.state === 'recording') this.recorder.stop() }

  /** Stops without transcribing (discard). */
  abort() { this.aborted = true; if (this.recorder?.state === 'recording') this.recorder.stop(); else this.stream?.getTracks().forEach((track) => track.stop()) }
}

/** The browser's speech recognition, or the record-and-transcribe fallback. */
function voiceRecognitionConstructor(): VoiceRecognitionConstructor | null {
  const speechWindow = window as Window & { SpeechRecognition?: VoiceRecognitionConstructor; webkitSpeechRecognition?: VoiceRecognitionConstructor }
  return speechWindow.SpeechRecognition || speechWindow.webkitSpeechRecognition || (RecordedVoiceRecognition.supported() ? RecordedVoiceRecognition : null)
}

/** Waits for a recorded clip's transcript before the composer reads it. */
async function settleVoice(recognition: VoiceRecognitionLike | null, commit: boolean) {
  if (!(recognition instanceof RecordedVoiceRecognition)) { recognition?.stop(); return }
  if (!commit) { recognition.abort(); return }
  const id = toast.loading('Transcribing your voice note...')
  recognition.stop()
  await recognition.done
  toast.dismiss(id)
}

function revokeAttachmentPreview(attachment?: PendingAttachment | null) {
  if (attachment?.previewUrl?.startsWith('blob:')) URL.revokeObjectURL(attachment.previewUrl)
}

function merchantFacingAgentReply(reply: string): string {
  return reply.replace(/\s*\[image:\s*https?:\/\/[^\]\s]+\]\s*/gi, '').trim()
}

// Msg now supports an inline 'planner-question' role so clarifying questions
// render as part of the normal chat thread instead of a blocking modal.
type Msg = { role: 'user' | 'assistant' | 'planner-question' | 'stopped'; content: string; question?: PlannerQuestion; attachments?: MessageAttachment[]; createdAt?: string; dismissed?: boolean; mode?: ThreadMode; commerceAction?: CommerceAction }

function formatChatTime(iso?: string) {
  if (!iso) return ''
  const date = safeDate(iso)
  if (!date) return ''
  const time = date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  const today = new Date()
  const sameDay = date.toDateString() === today.toDateString()
  return sameDay ? `Today at ${time}` : `${date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} at ${time}`
}

function UserPromptBubble({ content, attachments, createdAt, onEdit }: { content: string; attachments?: MessageAttachment[]; createdAt?: string; onEdit?: (value: string) => void }) {
  const [expanded, setExpanded] = useState(false)
  const isLong = content.length > 220 || content.split('\n').length > 3
  const time = formatChatTime(createdAt)

  return (
    <div className="flex min-w-0 lg:justify-end">
      <div className="min-w-0 w-full max-w-[min(100%,520px)]">
        {attachments?.length ? (
          <div className="mb-2 flex flex-wrap justify-end gap-2">
            {attachments.map((attachment, index) => (
              <img key={`${attachment.url}-${index}`} src={attachment.url} alt={attachment.name ?? 'Attached image'} className="h-20 w-20 rounded-xl object-cover" />
            ))}
          </div>
        ) : null}
        {content && (
          <div className={cn('whitespace-pre-line break-words [overflow-wrap:anywhere] rounded-xl border border-white/[0.07] bg-white/[0.05] px-4 py-3 text-[16px] leading-6 text-white/60', isLong && !expanded && 'line-clamp-4')}>
            {content}
          </div>
        )}
        {isLong && <button type="button" onClick={() => setExpanded((value) => !value)} className="mt-1.5 block ml-auto text-[14px] text-white/50 hover:text-white">{expanded ? 'Show less' : 'Show more'}</button>}
        <div className="mt-1.5 flex items-center justify-end gap-2 text-[12px] text-white/40">
          <button type="button" className="grid h-6 w-6 place-items-center rounded-md hover:bg-white/5 hover:text-white max-lg:h-9 max-lg:w-9" aria-label="Copy message" onClick={() => void navigator.clipboard.writeText(content)}>
            <Copy className="h-3.5 w-3.5" />
          </button>
          {onEdit && (
            <button type="button" className="grid h-6 w-6 place-items-center rounded-md hover:bg-white/5 hover:text-white max-lg:h-9 max-lg:w-9" aria-label="Edit message" onClick={() => onEdit(content)}>
              <Pencil className="h-3.5 w-3.5" />
            </button>
          )}
          {time && <span>{time}</span>}
        </div>
      </div>
    </div>
  )
}

/** Swaps a file with the one before it; the model reads attachments in this order. */
function moveEarlier(files: File[], index: number) {
  if (index < 1 || index >= files.length) return files
  const next = [...files]
  ;[next[index - 1], next[index]] = [next[index], next[index - 1]]
  return next
}

function CoreAttachmentChip({ file, onRemove, onMoveEarlier, tone = 'light' }: { file: File; onRemove?: () => void; onMoveEarlier?: () => void; tone?: 'light' | 'dark' }) {
  const [previewUrl, setPreviewUrl] = useState('')
  useEffect(() => {
    if (!file.type.startsWith('image/')) return
    const url = URL.createObjectURL(file)
    setPreviewUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [file])

  return (
    <div className={cn('group relative flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl border', tone === 'dark' ? 'border-white/10 bg-white/5' : 'border-black/10 bg-black/[0.04]')}>
      {previewUrl ? <img src={previewUrl} alt="Attached image preview" className="h-full w-full object-cover" /> : <Paperclip className={cn('h-5 w-5', tone === 'dark' ? 'text-emerald-300' : 'text-emerald-700')} />}
      {onMoveEarlier && <button type="button" onClick={onMoveEarlier} aria-label={`Move ${file.name} earlier`} title="Move earlier" className="absolute bottom-0.5 left-0.5 grid h-5 w-5 place-items-center rounded-full bg-black/65 text-[11px] leading-none text-white opacity-0 transition-opacity group-hover:opacity-100 focus:opacity-100">←</button>}
      {onRemove && <button type="button" onClick={onRemove} aria-label="Remove attachment" className="absolute right-0.5 top-0.5 grid h-5 w-5 place-items-center rounded-full bg-black/65 text-white opacity-0 transition-opacity group-hover:opacity-100 focus:opacity-100"><X className="h-3 w-3" /></button>}
    </div>
  )
}

function PendingImageChip({ attachment, onRemove, tone = 'light' }: { attachment: PendingAttachment; onRemove?: () => void; tone?: 'light' | 'dark' }) {
  return (
    <div className={cn('group relative flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl border', tone === 'dark' ? 'border-white/10 bg-white/5' : 'border-black/10 bg-black/[0.04]')}>
      <div className="relative h-full w-full overflow-hidden rounded-lg">
        <img src={attachment.previewUrl} alt="Attached image preview" className="h-full w-full object-cover" />
        {(attachment.uploading || attachment.error) && <div className={cn('absolute inset-0 grid place-items-center px-0.5 text-center text-[9px] font-medium', attachment.error ? 'bg-red-700/80 text-white' : 'bg-black/55 text-white')}>{attachment.error ? 'Failed' : 'Uploading'}</div>}
      </div>
      {onRemove && <button type="button" onClick={onRemove} aria-label="Remove attachment" className="absolute right-0.5 top-0.5 grid h-5 w-5 place-items-center rounded-full bg-black/65 text-white opacity-0 transition-opacity group-hover:opacity-100 focus:opacity-100"><X className="h-3 w-3" /></button>}
    </div>
  )
}

function AgentReply({ content, previewContent, running, awaiting, appName, firstBuild, isLatest, previewShowing, meta, messageKey, blueprint, approvalError, onBlueprintApprove, onBlueprintNameChange, loadAsset, blueprintApproved, onOpenPreview, rating, onRate, onUndo, planNote, onAddImageToChat, fromDesign }: { fromDesign?: boolean; content: string; previewContent?: string; running: boolean; awaiting?: boolean; appName?: string; firstBuild: boolean; isLatest: boolean; previewShowing: boolean; meta?: StreamMeta; messageKey: string; blueprint?: CoreBlueprint; approvalError?: string; onBlueprintApprove?: () => Promise<void>; onBlueprintNameChange?: (name: string) => void; loadAsset?: (path: string) => Promise<string>; blueprintApproved?: boolean; onOpenPreview?: () => void; rating?: 'up' | 'down' | null; onRate?: (value: 'up' | 'down' | null) => void; onUndo?: () => void; planNote?: string; onAddImageToChat?: (file: File) => void }) {
  return <AgentStream fromDesign={fromDesign} content={content} previewContent={previewContent} running={running} awaiting={awaiting} appName={appName} firstBuild={firstBuild} isLatest={isLatest} previewShowing={previewShowing} meta={meta} messageKey={messageKey} blueprint={blueprint} blueprintApproved={blueprintApproved} onBlueprintApprove={onBlueprintApprove} onBlueprintNameChange={onBlueprintNameChange} approvalError={approvalError} onOpenPreview={onOpenPreview} loadAsset={loadAsset} rating={rating} onRate={onRate} onUndo={onUndo} planNote={planNote} onAddImageToChat={onAddImageToChat} />
}

function WorkbenchStepCard({ step, onPreview }: { step: { id: string; title: string; detail?: string; status: 'active' | 'done' }; onPreview: () => void }) {
  const [open, setOpen] = useState(false)
  if (step.status === 'active') return <div className="flex min-h-10 items-center gap-2 text-sm text-white/75" role="status"><span className="h-2 w-2 animate-pulse rounded-full bg-emerald-300"/><span className="animate-pulse">{step.title}</span><ChevronRight className="h-4 w-4 text-white/35"/></div>
  return <article className="w-full max-w-[680px] rounded-xl border border-white/[0.08] bg-[#171b19] p-3"><div className="flex items-center justify-between gap-3"><p className="text-sm font-medium text-white">{step.title}</p><div className="flex gap-3 text-xs"><button type="button" onClick={() => setOpen((value) => !value)} className="text-white/50 hover:text-white">{open ? 'Hide details' : 'Details'}</button><button type="button" onClick={onPreview} className="text-emerald-300 hover:text-emerald-200">Preview</button></div></div>{open && step.detail && <p className="mt-2 text-sm leading-5 text-white/55">{step.detail}</p>}</article>
}

function PlannerQuestionCard({
  question,
  index,
  total,
  onSubmit,
  onSkip,
}: {
  question: PlannerQuestion
  index: number
  total: number
  onSubmit: (value: string) => void
  onSkip: () => void
}) {
  const [open, setOpen] = useState(true)
  const [selected, setSelected] = useState(question.options?.[0] ?? '')
  const [custom, setCustom] = useState('')

  useEffect(() => {
    setSelected(question.options?.[0] ?? '')
    setCustom('')
    setOpen(true)
  }, [question.id, question.options])

  return (
    <div className="max-w-[640px]">
      <button type="button" onClick={() => setOpen((current) => !current)} className="mb-3 inline-flex items-center gap-1 text-[14px] text-white/55 hover:text-white">
        Waiting for answers
        <ChevronRight className={cn('h-3.5 w-3.5 transition-transform', open && 'rotate-90')} />
      </button>
      {open && (
        <div className="rounded-2xl border border-white/10 bg-[#1a1c1b] px-4 py-3.5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="text-[15px] font-semibold text-white">{question.question}</div>
              <p className="mt-1 text-[13px] text-white/45">{question.why}</p>
            </div>
            <button type="button" onClick={() => setOpen(false)} className="text-white/35 hover:text-white" aria-label="Collapse question">
              <X className="h-4 w-4" />
            </button>
          </div>
          {question.options && question.options.length > 0 ? (
            <div className="mt-3 space-y-1.5">
              {question.options.map((option) => {
                const active = selected === option
                return (
                  <button
                    key={option}
                    type="button"
                    onClick={() => setSelected(option)}
                    className={cn('flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[14px] text-white/85', active ? 'bg-white/10' : 'hover:bg-white/5')}
                  >
                    <span className={cn('grid h-4 w-4 place-items-center rounded-full border', active ? 'border-[#3ddc84]' : 'border-white/25')}>
                      {active && <span className="h-2 w-2 rounded-full bg-[#3ddc84]" />}
                    </span>
                    {option}
                  </button>
                )
              })}
            </div>
          ) : (
            <input
              value={custom}
              onChange={(event) => setCustom(event.target.value)}
              placeholder={/phone/i.test(question.question) ? 'Phone number' : 'Type your answer…'}
              className="mt-3 w-full rounded-xl border border-white/10 bg-transparent px-3 py-2 text-sm text-white outline-none"
            />
          )}
          <div className="mt-3 flex items-center justify-between">
            <div className="flex items-center gap-1 text-white/35">
              <span className="grid h-7 w-7 place-items-center rounded-lg"><ChevronLeft className="h-4 w-4" /></span>
              <span className="grid h-7 w-7 place-items-center rounded-lg"><ChevronRight className="h-4 w-4" /></span>
              {total > 1 && <span className="ml-1 text-[11px]">{index + 1}/{total}</span>}
            </div>
            <div className="flex items-center gap-3">
              <button type="button" onClick={onSkip} className="text-[13px] text-white/55 hover:text-white">Skip</button>
              <button
                type="button"
                onClick={() => onSubmit((question.options?.length ? selected : custom).trim())}
                disabled={!(question.options?.length ? selected : custom).trim()}
                className="rounded-full bg-[#22c55e] px-4 py-1.5 text-[13px] font-semibold text-white hover:bg-[#16a34a] disabled:opacity-40"
              >
                Submit
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function BuildFlow({ progress, onRetry }: { progress: BuildProgress; onOpenPreview: () => void; onRetry?: () => void }) {
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [cardOpen, setCardOpen] = useState(true)
  const failed = progress.phase === 'error'
  return (
    <div className="max-w-[640px] space-y-4">
      {cardOpen && (
        <div className="relative overflow-hidden rounded-2xl border border-[#3ddc84]/45 bg-[#1a1c1b] px-4 py-3.5 shadow-[0_0_0_1px_rgba(61,220,132,0.18),0_10px_28px_-18px_rgba(61,220,132,0.9)]">
          <div className="flex items-start justify-between gap-3">
            <div className={cn('text-[15px] font-medium', failed ? 'text-[#f07178]' : 'text-white')}>{progress.cardTitle}</div>
            <button type="button" onClick={() => setCardOpen(false)} className="text-white/35 hover:text-white" aria-label="Dismiss status"><X className="h-4 w-4" /></button>
          </div>
          <div className={cn('mt-4 flex items-center', failed ? 'justify-end' : 'justify-between')}>
            {!failed && (
              <div className="flex items-center gap-1 text-white/30">
                <ChevronLeft className="h-4 w-4" />
                <ChevronRight className="h-4 w-4" />
              </div>
            )}
            <div className="flex items-center gap-3">
              <button type="button" onClick={() => setDetailsOpen((current) => !current)} className="text-[13px] text-white/70 hover:text-white">View Details</button>
              {failed && (
                <button type="button" onClick={onRetry} className="rounded-full bg-[#22c55e] px-3.5 py-1.5 text-[13px] font-semibold text-white">Retry</button>
              )}
            </div>
          </div>
          {detailsOpen && <p className="mt-2 pl-2 text-[13px] text-white/50">{failed ? (progress.detail || progress.cardTitle) : (progress.previewLabel || progress.cardTitle)}</p>}
        </div>
      )}
      {failed ? (
        <p className="text-[15px] leading-relaxed text-white/85">The build failed. You can try again.</p>
      ) : (
        <p className="text-[15px] leading-relaxed text-white/85">Alright. I&apos;ll proceed build the storefront itself.</p>
      )}
      {progress.galleryTitle && progress.images.length > 0 && (
        <div className="rounded-2xl border border-white/10 bg-[#1a1c1b] p-3">
          <div className="px-1 text-[14px] font-medium text-white">{progress.galleryTitle}</div>
          <div className="mt-2 overflow-hidden rounded-xl border border-black/10 bg-[#f6f4ef]">
            <div className="flex items-center gap-2 border-b border-black/5 px-3 py-2">
              <Search className="h-3.5 w-3.5 text-black/30" />
              <div className="h-5 flex-1 rounded-md bg-white" />
            </div>
            <div className="flex gap-1.5 p-2">
              {progress.images.slice(0, 4).map((url) => (
                <img key={url} src={url} alt="" className="h-28 flex-1 rounded-md object-cover" />
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}


function failureStoreName(name: string) {
  const clean = name.trim()
  if (!clean || clean === 'New chat' || clean === 'My Store') return 'store'
  return clean.charAt(0).toLowerCase() + clean.slice(1)
}

function BuildFailedPreview({ storeName, onRetry }: { storeName: string; onRetry: () => void }) {
  return (
    <div className="flex h-full flex-col items-center justify-center px-8 text-center">
      <div className="grid h-16 w-16 place-items-center rounded-full bg-[#ef4444] text-3xl font-semibold text-white shadow-[0_0_36px_rgba(239,68,68,0.45)]">!</div>
      <h2 className="mt-6 text-[28px] font-semibold tracking-tight text-white">Build failed</h2>
      <p className="mt-3 max-w-[320px] text-[14px] leading-relaxed text-white/55">
        We couldn&apos;t build your {failureStoreName(storeName)}. Try again, or contact support if the problem continues.
      </p>
      <button type="button" onClick={onRetry} className="mt-6 rounded-xl border border-white/25 px-5 py-2 text-[14px] text-white hover:bg-white/5">
        Retry build
      </button>
    </div>
  )
}

function StoppedCard({ onDismiss, onOpenPreview }: { onDismiss: () => void; onOpenPreview: () => void }) {
  return (
    <div className="w-full max-w-[680px] rounded-2xl border border-[#3ddc84]/45 bg-[#1a1c1b] px-4 py-3.5 shadow-[0_0_0_1px_rgba(61,220,132,0.18),0_10px_28px_-18px_rgba(61,220,132,0.9)]">
      <div className="flex items-start justify-between gap-3">
        <p className="text-[15px] font-medium text-white">Stopped</p>
        <button type="button" onClick={onDismiss} className="text-white/35 hover:text-white" aria-label="Dismiss stopped status">
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="mt-4 flex justify-end">
        <button type="button" onClick={onOpenPreview} className="text-[13px] text-white/70 hover:text-white">View Details</button>
      </div>
    </div>
  )
}

type LinkState = 'online' | 'reconnecting' | 'offline'

function ConnectionPill({ state, onDismiss, busy = false }: { state: Exclude<LinkState, 'online'>; onDismiss: () => void; busy?: boolean }) {
  const offline = state === 'offline'
  return (
    <div className="pointer-events-none fixed inset-x-0 top-4 z-[90] flex justify-center">
      <div className={cn(
        'pointer-events-auto inline-flex items-center gap-2.5 rounded-full border bg-[#141615]/95 px-3.5 py-1.5 text-[13px] font-medium shadow-[0_10px_30px_rgba(0,0,0,0.45)]',
        offline ? 'border-[#ef4444] text-[#f87171]' : 'border-[#f59e0b] text-[#fbbf24]',
      )}>
        <span>{offline ? (busy ? 'Offline. Your build is still running' : 'No connection') : busy ? 'Reconnecting… your build is still running' : 'Reconnecting'}</span>
        <button type="button" onClick={onDismiss} aria-label="Dismiss connection status" className="text-current">
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  )
}

/** What Lovable shows while a project opens: the workbench's own outline, filled in once the thread is ready. */
function WorkbenchSkeleton({ showPreview, snapshotUrl }: { showPreview: boolean; snapshotUrl?: string }) {
  const pill = 'animate-pulse rounded-full bg-white/[0.07]'
  return (
    <div className="absolute inset-0 z-[15] grid bg-[oklch(0.2474_0.002_107)] lg:grid-cols-[clamp(300px,25%,380px)_minmax(0,1fr)]" role="status" aria-label="Opening your project">
      <div className="flex min-h-0 flex-col justify-end px-2 pb-2 pt-12">
        <div className="flex flex-1 items-center justify-center"><span className="h-4 w-4 animate-spin rounded-full border-2 border-white/15 border-t-white/55 motion-reduce:animate-none" aria-hidden /></div>
        <div className="flex h-[96px] flex-col justify-between rounded-[24px] bg-[oklch(0.272_0.002_107)] p-3 shadow-[0_0_0_1px_rgba(255,255,255,0.1)]">
          <div className={`h-3 w-40 ${pill}`} />
          <div className="flex items-center justify-between"><div className={`h-8 w-8 ${pill}`} /><div className="flex gap-2"><div className={`h-7 w-16 ${pill}`} /><div className={`h-8 w-8 ${pill}`} /><div className={`h-8 w-8 ${pill}`} /></div></div>
        </div>
      </div>
      {showPreview && <div className="hidden min-h-0 flex-col lg:flex">
        <div className="flex h-12 shrink-0 items-center justify-between px-3"><div className="flex gap-2"><div className={`h-8 w-8 ${pill}`} /><div className={`h-8 w-44 ${pill}`} /><div className={`h-8 w-8 ${pill}`} /></div><div className={`h-8 w-20 ${pill}`} /></div>
        {/* The app itself, blurred, from the first paint (Lovable's reopen); the live preview replaces it when ready. */}
        <div className="relative mb-2 mr-2 min-h-0 flex-1 overflow-hidden rounded-2xl shadow-[0_0_0_1px_rgba(119,119,113,0.32)]">
          {snapshotUrl && <img src={snapshotUrl} alt="" aria-hidden="true" decoding="async" fetchPriority="high" className="h-full w-full scale-105 object-cover object-top blur-xl" />}
        </div>
      </div>}
    </div>
  )
}

function ConnectionCanvas() {
  const bar = 'rounded-full bg-white/10'
  return (
    <div className="absolute inset-0 z-30 flex gap-3 bg-[#1c1e1d] p-3" aria-hidden>
      <div className="flex min-w-0 flex-1 flex-col px-8 py-6">
        <div className="ml-auto h-10 w-72 rounded-2xl bg-white/10" />
        <div className="mt-8 h-3 w-28 rounded-full bg-white/[0.08]" />
        <div className={`mt-4 h-3 w-[340px] max-w-full ${bar}`} />
        <div className={`mt-2 h-3 w-56 ${bar}`} />
        <div className={`mt-6 h-3 w-36 ${bar}`} />
        <div className="mt-6 h-44 w-full max-w-[520px] rounded-2xl bg-white/[0.06]" />
        <div className="mt-auto h-[72px] w-full max-w-[520px] rounded-[22px] bg-white/[0.06]" />
      </div>
      <div className="hidden min-h-0 w-[min(460px,44%)] flex-col rounded-[22px] border border-white/10 lg:flex">
        <div className="flex items-center justify-between px-3 py-3">
          <div className="h-4 w-4 rounded bg-white/10" />
          <div className="flex gap-2">
            <div className="h-7 w-16 rounded-lg bg-white/10" />
            <div className="h-7 w-24 rounded-lg bg-white/10" />
          </div>
        </div>
        <div className="flex flex-1 flex-col items-center justify-center gap-4">
          <div className="h-16 w-16 rounded-2xl bg-white/10" />
          <div className="h-3 w-40 rounded-full bg-white/10" />
        </div>
      </div>
    </div>
  )
}

type UserRecord = {
  id?: string
  email: string
  name?: string
  created_at?: string
  createdAt?: string
  plan?: 'free' | 'premium'
  preferences?: Record<string, unknown>
  user_metadata?: Record<string, string | undefined>
}
type Conversation = { id: string; title: string; created_at?: string; updated_at?: string; user_id?: string; store_id?: string | null }
type MessageRecord = { id: string; conversation_id: string; role: 'user' | 'assistant'; content: string; created_at: string; user_id: string; mode?: ThreadMode | null }

type OrderRecord = {
  shippingFee?: string | number | null
  id: string; customerEmail: string; customerName?: string; customerPhone?: string | null
  shippingAddress?: string | null; shippingCity?: string | null; shippingCountry?: string | null
  totalAmount: string | number; currency: string; status: string; paymentRef?: string; paystackRef?: string
  items: Array<{ productId?: string; productName?: string; quantity: number; price: string | number }>
  merchantAmount?: string | number | null; seltraFee?: string | number | null; createdAt: string
}
type CustomerRecord = {
  id: string; name?: string | null; email: string; phone?: string | null; address?: string | null
  city?: string | null; country?: string | null; marketingOptIn: boolean; orderCount: number
  totalSpent: string | number; currency: string; lastOrderAt?: string | null; isRecurring: boolean
}
type LedgerTransaction = Transaction
type Ledger = { balance: string | number; currency: string; transactions: LedgerTransaction[]; total?: number; page?: number; perPage?: number }
type PayoutOption = { label: string; code: string }
type InvoiceRecord = {
  id: string; number: string; customerName: string; customerEmail: string
  subtotal: string | number; tax: string | number; discount: string | number; total: string | number
  currency: string; status: string; dueDate?: string | null; pdfUrl?: string | null; createdAt: string; sentAt?: string | null
  items: Array<{ id: string; description: string; quantity: number; unitPrice: string | number; total: string | number }>
}
const round2 = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100

/** Same rule as the Backend: the discount % comes off the subtotal, then tax % is charged on what remains. */
function invoicePreview(form: { tax: string; discount: string; items: Array<{ quantity: string; unitPrice: string }> }) {
  const taxRate = Number(form.tax || 0)
  const discountRate = Number(form.discount || 0)
  const invalid = ![taxRate, discountRate].every((rate) => Number.isFinite(rate) && rate >= 0 && rate <= 100)
  const subtotal = round2(form.items.reduce((sum, item) => {
    const quantity = Number(item.quantity || 1)
    const price = Number(item.unitPrice || 0)
    return price > 0 && quantity > 0 ? sum + price * quantity : sum
  }, 0))
  const discount = invalid ? 0 : round2(subtotal * discountRate / 100)
  const tax = invalid ? 0 : round2((subtotal - discount) * taxRate / 100)
  return { subtotal, discount, tax, total: round2(Math.max(0, subtotal - discount + tax)), taxRate, discountRate, invalid }
}

type NotificationRecord = NotificationItem
type Paginated<T> = { data: T[]; total: number; page: number; perPage: number }
type MarketingHistoryRecord = {
  id: string
  channel: 'email' | 'sms'
  audience: 'single' | 'bulk'
  subject?: string
  message?: string
  recipientCount?: number
  sent?: number
  failed?: number
  status?: string
  customerName?: string
  createdAt: string
}
type MarketingTemplateRecord = {
  id: string
  channel: 'email' | 'sms'
  name: string
  subject?: string | null
  message: string
  createdAt: string
  updatedAt: string
}
type ProductRecord = {
  id: string
  name: string
  description?: string | null
  price: string | number
  currency: string
  category?: string | null
  images?: { url: string; isPrimary: boolean }[]
  variants?: { id?: string; name: string; value: string }[]
  slug?: string | null
  sku?: string | null
  compareAtPrice?: string | number | null
  quantity?: number | null
  trackInventory?: boolean
  seoTitle?: string | null
  seoDescription?: string | null
  status?: 'draft' | 'active' | 'archived'
  source?: 'ai_generated' | 'merchant' | 'imported' | 'synced'
  manualFields?: string[]
  version?: number
  storefront?: 'live' | 'hidden'
  lowStock?: boolean
}

const GHANA_TELCOS: PayoutOption[] = [
  { label: 'MTN Mobile Money', code: '1' },
  { label: 'Telecel Cash', code: '6' },
  { label: 'AT Money', code: '7' },
]

// Fallback only: the real list is loaded from Moolre (codes are Moolre's own bank codes).
const GHANA_BANKS: PayoutOption[] = [
  { label: 'ABSA BANK GHANA', code: '030100' },
  { label: 'ACCESS BANK GHANA', code: '030402' },
  { label: 'ADB BANK GHANA', code: '030301' },
]

function buildFeedback(store?: StoreData | null): string {
  const safeStore = store ?? {
    name: 'Your store',
    slug: 'your-store',
    targetAudience: 'your customers',
    products: [],
  } as StoreData
  const c = (safeStore as unknown as { canonical: Record<string, unknown> }).canonical ?? {}
  const cats = Array.isArray(c.productCategories) ? (c.productCategories as string[]).join(', ') : 'your catalog'
  const prodCount = Array.isArray(safeStore.products) ? safeStore.products.length : 0
  return [
    `**${safeStore.name}** is ready.`,
    `Positioned for ${safeStore.targetAudience ?? 'your customers'} with ${prodCount} products across ${cats}.`,
    `Payment is wired for checkout. Your store is live at \`${safeStore.slug}.seltra.co\`.`,
    `Ask me to add products, update colors, refine copy, or attach a logo file.`,
  ].join('\n\n')
}

// ── Merges the merchant's planner answers back into a single enriched prompt string.
// Mirrors mergeAnswersIntoPrompt() in the backend planner agent, kept client-side so
// the enriched prompt can be sent straight into the existing /store/build endpoint
// with zero backend changes. ──
function mergeAnswersIntoPrompt(originalPrompt: string, answers: Record<string, string>): string {
  const lines = Object.values(answers)
    .map((v) => (v ?? '').trim())
    .filter(Boolean)
  if (lines.length === 0) return originalPrompt
  return `${originalPrompt}\n\nAdditional details from merchant:\n${lines.join('\n')}`
}

type SidebarSharedProps = {
  user: { id?: string; email: string; name: string; joinedAt?: string; plan?: 'free' | 'premium'; preferences?: Record<string, unknown> } | null
  credits: { used: number; limit: number; balance?: number; held?: number; resetsAt: string; period?: 'day' | 'month'; monthlyCap?: number; monthlyRemaining?: number; estimates?: { firstBuild: number; edit: number } } | null
  onUpgrade: () => void
  tab: string
  setTab: (t: string) => void
  onSignOut: () => void
  onNewStore: () => void
  open: boolean
  onToggle: () => void
  conversations: Conversation[]
  activeConversationId: string | undefined
  onLoadConversation: (c: Conversation) => void
  onDeleteConversation: (id: string) => void
  showCollapseControl?: boolean
  workbenchActive?: boolean
}

function WhatsNewBanner({ onDismiss }: { onDismiss: () => void }) {
  const announcement = WHATS_NEW[CURRENT_ANNOUNCEMENT_VERSION]
  if (!announcement) return null
  return (
    <section className="relative mx-4 mt-3 shrink-0 overflow-hidden rounded-2xl border border-primary/50 bg-primary/75 px-4 py-3 text-primary-foreground shadow-lg shadow-primary/10 sm:mx-6 sm:px-5">
      <div className="flex gap-3 pr-8">
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-black/10 text-primary-foreground">
          <Sparkles className="h-4 w-4" />
        </div>
        <div className="min-w-0">
          <h2 className="text-sm font-semibold tracking-tight">{announcement.title}</h2>
          <p className="mt-0.5 max-w-3xl text-[13px] leading-snug text-primary-foreground/85 line-clamp-2">{announcement.body}</p>
        </div>
      </div>
      <button type="button" onClick={onDismiss} aria-label="Dismiss announcement" className="absolute right-3 top-3 rounded-lg p-1.5 text-primary-foreground/70 transition hover:bg-black/10 hover:text-primary-foreground">
        <X className="h-4 w-4" />
      </button>
    </section>
  )
}

export default function DashboardPage() {
  useDashboardLanguage()
  const workbench = useWorkbenchState()
  const fastIntentPromiseRef = useRef<Promise<{ name: string; intent: string }> | null>(null)
  const projectCreatePromiseRef = useRef<{ prompt: string; promise: Promise<{ data: { store: StoreData } | null; error: string | null; aborted?: boolean }> } | null>(null)
  const replayApprovalResolveRef = useRef<(() => void) | null>(null)
  const replayAnswerResolveRef = useRef<(() => void) | null>(null)
  const replayAnswersRef = useRef<Record<string, string>>({})
  const router = useRouter()
  const storeContext = useStore()
  const activeStore = storeContext.activeStore
  const activeStoreRef = useRef(activeStore)
  activeStoreRef.current = activeStore
  const [coreWorkspaceOpened, setCoreWorkspaceOpened] = useState(false)
  const [projectSessionActive, setProjectSessionActive] = useState(false)
  const coreClientRef = useRef<CoreClient | null>(null)
  const coreSessionCacheRef = useRef<{ tenantId: string; session?: CoreSession; pending?: Promise<CoreSession> } | null>(null)
  const coreRuntimeRef = useRef<string>()
  const coreTenantRef = useRef<string>()
  const coreChatRef = useRef<number>()
  const coreIntentRef = useRef<string>()
  const coreCompletedIntentRef = useRef<string>()
  const coreRunRef = useRef<{ id: string; idempotencyKey: string; startedAt: number }>()
  const coreWatchdogRunIdRef = useRef('')
  const coreWatchdogArmedAtRef = useRef<number>()
  const coreLastFrameAtRef = useRef<number>()
  const coreWatchdogSuspendedAtRef = useRef<number>()
  const coreWatchdogFiringRef = useRef(false)
  const coreImageFallbacksRef = useRef(new Set<string>())
  const coreRunCompletedRef = useRef(false)
  const coreToolFailuresRef = useRef(new Map<string, string>())
  const coreRunFinalizationRef = useRef<{ runId: string; promise: Promise<void> }>()
  const [workflowRunId, setWorkflowRunId] = useState('')
  const [coreWatchdogAcceptedRunId, setCoreWatchdogAcceptedRunId] = useState('')
  const [coreUnderstanding, setCoreUnderstanding] = useState('')
  const previewOpenedForRunRef = useRef('')
  // Set when a build starts, cleared when its preview has opened the pane.
  const buildAwaitingPreviewRef = useRef(false)
  const coreRunEventQueueRef = useRef<Promise<void>>(Promise.resolve())
  const pendingBrowserQaRef = useRef<Array<Record<string, unknown>>>([])
  const flushPendingBrowserQaRef = useRef<() => void>(() => undefined)
  const previewOverlayReasonsRef = useRef(new Set<string>())
  const runTimingStartRef = useRef<Record<string, number>>({})
  const emitRunTiming = useCallback((phase: string, meta: Record<string, unknown> = {}) => {
    const run = coreRunRef.current
    if (!run) return
    const started = runTimingStartRef.current[phase] ?? Date.now()
    const ended = Date.now()
    const payload = {
      phase,
      startedAt: new Date(started).toISOString(),
      endedAt: new Date(ended).toISOString(),
      ms: Math.max(0, ended - started),
      ...(coreClientRef.current?.traceId
        ? { coreTraceId: coreClientRef.current.traceId }
        : {}),
      ...meta,
    }
    delete runTimingStartRef.current[phase]
    console.info('[builder] run timing', JSON.stringify({ runId: run.id, ...payload }))
  }, [])
  const beginRunTiming = useCallback((phase: string, meta: Record<string, unknown> = {}) => {
    const started = Date.now()
    runTimingStartRef.current[phase] = started
    return (nextMeta: Record<string, unknown> = {}) => emitRunTiming(phase, { ...meta, ...nextMeta })
  }, [emitRunTiming])
  const persistRunEventRef = useRef<(type: string, phase?: string, state?: 'running' | 'waiting_for_user' | 'completed' | 'failed' | 'stopped', payload?: Record<string, unknown>, requirePersistence?: boolean) => Promise<void>>(async () => undefined)
  const runEventStreamRef = useRef<{ addOptimistic: (event: { runId: string; type: string; phase?: string; agent?: string; eventKey: string; payload: Record<string, unknown> }) => void } | null>(null)
  const coreRunProjectRef = useRef<string>()
  const localRunProjectRef = useRef<{ projectId: string; runId?: string }>()
  const coreRunHeartbeatRef = useRef<number>()
  // React state updates on the next render. Guard dispatches synchronously so
  // a double click (or a second submit before that render) cannot start two runs.
  const corePromptInFlightRef = useRef(false)
  const coreAppRef = useRef<number>()
  // Dynamic questions generated from the prompt by the Backend planner while the sandbox is still booting.
  const preBriefRef = useRef('')
  const prePlanRef = useRef<{ promise: Promise<Record<string, string> | null>; resolve: (answers: Record<string, string> | null) => void } | null>(null)
  const preAnswersRef = useRef<Record<string, string> | null>(null)
  const preAnsweredRef = useRef(false)
  const preShownRef = useRef(false)
  const preQuestionTextRef = useRef<Record<string, string>>({})
  const coreAppSourceWrittenRef = useRef(false)
  const coreSourceEditsRef = useRef(0)
  const coreRetryAssetRef = useRef<(prompt: string) => Promise<void>>(async () => undefined)
  const coreMessageRef = useRef<number>()
  const coreReplyRef = useRef('')
  /** A Plan-mode plan written this run (write_plan); shown as the reply and counted as the run's result. */
  const corePlanTextRef = useRef('')
  /** The plan reply was saved to the conversation (once per run). */
  const corePlanSavedRef = useRef(false)
  /** A Chat or Plan turn writes no code, so the preview does not pop open for it (the merchant can still open it). */
  // True when the plan's design cards opened the Core connection: nothing was built, so the preview stays shut.
  const quietConnectRef = useRef(false)
  const isQuietTurn = () => quietConnectRef.current || coreLastPromptRef.current?.mode === 'chat' || coreLastPromptRef.current?.mode === 'plan'
  // When the agent's turn continues after a question (same Core message), a new bubble starts below the answers; it
  // shows only the text after this offset so the opening line is not repeated.
  const coreReplyShownOffsetRef = useRef(0)
  // The text already shown when the offset was taken. A reply that does not start with it is a new reply, shown whole.
  const coreReplyShownPrefixRef = useRef('')
  const coreDashboardConversationRef = useRef<string>()
  const coreEventsRef = useRef<CoreEvents | null>(null)
  const [corePreviewUrl, setCorePreviewUrl] = useState('')
  const corePreviewUrlRef = useRef('')
  corePreviewUrlRef.current = corePreviewUrl
  const previewProbeUrlRef = useRef('')
  const previewProbeGenerationRef = useRef(0)
  const previewFailureRecordedRef = useRef(new Set<string>())
  const [coreStreamingPreview, setCoreStreamingPreview] = useState('')
  const [coreGenericEvents, setCoreGenericEvents] = useState<Array<{ id: string; title: string; payload: string }>>([])
  const [coreActivity, setCoreActivity] = useState<CoreActivity[]>([])
  const [clientRunSteps, setClientRunSteps] = useState<Array<{ id: string; label: string; at: number; source: 'client' }>>([])
  const pendingCoreActivityRef = useRef<CoreActivity[]>([])
  const coreActivityRafRef = useRef<number>()
  useEffect(() => () => {
    if (coreActivityRafRef.current !== undefined) window.cancelAnimationFrame(coreActivityRafRef.current)
    coreActivityRafRef.current = undefined
    pendingCoreActivityRef.current = []
  }, [])
  const [coreFrameError, setCoreFrameError] = useState('')
  const [corePreviewLoaded, setCorePreviewLoaded] = useState(false)
  // The iframe's `load` fires before a heavy app (WebGL) has painted. When the project has a saved screenshot, keep it
  // (blurred) on screen for a moment after `load`, then swap straight to the live app: never through a blank frame.
  const [previewSettled, setPreviewSettled] = useState(false)
  useEffect(() => {
    if (!corePreviewLoaded) { setPreviewSettled(false); return }
    if (!(activeStore?.dashboardApp?.heroSnapshotUrl || activeStore?.heroSnapshotUrl)) { setPreviewSettled(true); return }
    const timer = window.setTimeout(() => setPreviewSettled(true), 1200)
    return () => window.clearTimeout(timer)
  }, [corePreviewLoaded, activeStore?.dashboardApp?.heroSnapshotUrl, activeStore?.heroSnapshotUrl])
  const [previewRoute, setPreviewRoute] = useState('/')
  const [previewRoutes, setPreviewRoutes] = useState<string[]>(['/'])
  const [routeMenuOpen, setRouteMenuOpen] = useState(false)
  const [previewReloadKey, setPreviewReloadKey] = useState(0)
  const [previewRecovering, setPreviewRecovering] = useState(false)
  const [previewRecoveryError, setPreviewRecoveryError] = useState('')
  const previewRecoveryTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const previewRecoveryInFlightRef = useRef(false)
  // The app's dev server failed while it was still being written: restarted quietly once the build finishes.
  const previewErroredMidBuildRef = useRef(false)
  const previewUrlAtRecoveryRef = useRef('')
  const corePreviewFrameRef = useRef<HTMLIFrameElement | null>(null)
  const completionTonePlayedForRef = useRef('')
  const finishSummaryRef = useRef('')
  const corePreviewScreenshotRequestRef = useRef<string>()
  // The project whose app has already been on screen in the preview. After that the app itself is always shown (a
  // reload mid-build never brings the tips back over a blank frame).
  const [previewShownFor, setPreviewShownFor] = useState('')
  const heroCaptureAttemptedRef = useRef('')
  const persistHeroSnapshotRef = useRef<(projectId: string, coreAppId: number, dataUrl: string) => void>(() => undefined)
  // True from blueprint approval until the model finishes. While it is set, the dev server may already
  // be serving a half-written app, so preview events must not end or fail the run.
  const coreBuildActiveRef = useRef(false)
  const startDevServerRef = useRef<(runtimeId: string, appId: number) => void>(() => undefined)
  const [corePreviewScreenshot, setCorePreviewScreenshot] = useState('')
  const [coreElementPickerActive, setCoreElementPickerActive] = useState(false)
  const [coreSelectedComponents, setCoreSelectedComponents] = useState<Array<{ id: string; name: string; runtimeId?: string; relativePath: string; lineNumber: number; columnNumber: number; tag?: string; text?: string }>>([])
  const coreSelectedRef = useRef<typeof coreSelectedComponents>([])
  coreSelectedRef.current = coreSelectedComponents
  type PreviewComment = { id: string; px: number; py: number; text: string; name?: string; sent: boolean }
  const [previewTool, setPreviewTool] = useState<'text' | 'comment' | 'annotate' | null>(null)
  const [commentDraft, setCommentDraft] = useState<{ px: number; py: number; name?: string; id?: string; tag?: string; text?: string; note: string; send: boolean } | null>(null)
  const [commentClickToAdd, setCommentClickToAdd] = useState(true)
  const [annotStrokes, setAnnotStrokes] = useState<AnnotationStroke[]>([])
  const [annotRedo, setAnnotRedo] = useState<AnnotationStroke[]>([])
  const annotateCaptureRef = useRef<AnnotationStroke[] | null>(null)
  const annotationAttachRef = useRef<(dataUrl: string, strokes: AnnotationStroke[]) => void>(() => undefined)
  const [previewComments, setPreviewComments] = useState<PreviewComment[]>([])
  const elementAtRequestRef = useRef<{ id: string; resolve: (component: { id: string; name: string; tag?: string; text?: string } | null) => void } | null>(null)
  const [publishPanelOpen, setPublishPanelOpen] = useState(false)
  const [corePreviewConsole, setCorePreviewConsole] = useState<Array<{ level: string; message: string; timestamp: string }>>([])
  const [corePreviewConsoleOpen, setCorePreviewConsoleOpen] = useState(false)
  const [corePreviewError, setCorePreviewError] = useState('')
  const [coreGatewayError, setCoreGatewayError] = useState('')
  const [previewTipIndex, setPreviewTipIndex] = useState(0)
  const [previewTipsDismissed, setPreviewTipsDismissed] = useState(false)
  const [previewTipPaused, setPreviewTipPaused] = useState(false)
  const [coreFiles, setCoreFiles] = useState<File[]>([])
  const coreMessageAttachmentUrlsRef = useRef<string[]>([])
  const [coreConnected, setCoreConnected] = useState(false)
  const [coreConnectionError, setCoreConnectionError] = useState('')
  const [coreQuestionnaire, setCoreQuestionnaire] = useState<CoreQuestionnaire | null>(null)
  const [corePendingInputs, setCorePendingInputs] = useState<Array<{
    requestId: string
    chatId: number
    kind: string
    toolName?: string
    toolDescription?: string | null
    inputPreview?: string | null
    allowAlways?: boolean
    isResponding?: boolean
    auto?: boolean
  }>>([])
  const corePendingInputsRef = useRef<typeof corePendingInputs>([])
  const updateCorePendingInputs = (
    update: (current: typeof corePendingInputs) => typeof corePendingInputs,
  ) => {
    const next = update(corePendingInputsRef.current)
    corePendingInputsRef.current = next
    setCorePendingInputs(next)
  }
  const [coreQuestionnaireSummary, setCoreQuestionnaireSummary] = useState<Array<{ question: string; answer: string }> | null>(null)
  const coreQuestionnaireRef = useRef<CoreQuestionnaire | null>(null)
  const coreQuestionnaireInFlightRef = useRef<Set<string>>(new Set())
  // Whether the running request is waiting for a free model (asked only while something runs).
  const checkModelQueue = async () => {
    const tenantId = activeStore?.id ?? coreTenantRef.current
    const coreUrl = process.env.NEXT_PUBLIC_CORE_URL?.replace(/\/$/, '')
    if (!tenantId || !coreUrl) return null
    const session = await getCoreSession(tenantId)
    const response = await fetch(`${coreUrl}/api/queue/status`, { headers: { authorization: `Bearer ${session.coreToken}` }, cache: 'no-store' })
    return response.ok ? (await response.json() as { queued: boolean; waitingMs: number }) : null
  }

  const logCorePhase = useCallback((phase: string) => {
    const projectId = activeStore?.id ?? coreTenantRef.current
    if (!projectId) return
    const at = Date.now()
    console.info(JSON.stringify({ event: 'core_project_phase', projectId, phase, at: new Date(at).toISOString(), monotonicMs: Math.round(performance.now()) }))
    setClientRunSteps((current) => [...current.filter((step) => step.id !== phase), { id: phase, label: phase.replaceAll('_', ' '), at, source: 'client' }])
  }, [activeStore?.id])
  const getCoreSession = async (tenantId: string, refresh = false): Promise<CoreSession> => {
    let cache = coreSessionCacheRef.current
    if (!cache || cache.tenantId !== tenantId) {
      cache = { tenantId }
      coreSessionCacheRef.current = cache
    }
    if (refresh) { cache.session = undefined; cache.pending = undefined }
    // A cached token is reused only while it has more than a minute left; then one fresh session replaces it.
    if (cache.session && (cache.session.expiresAt ?? 0) - Date.now() < 60_000) cache.session = undefined
    if (cache.session) return cache.session
    if (cache.pending) return cache.pending
    const sessionOpenTimer = beginRunTiming('session_open', { tenantId })
    logCorePhase('project session request')
    const pending = apiFetch<CoreSession>('/api/v5/builder/session', { method: 'POST', body: JSON.stringify({ tenantId }) }).then(({ data, error, status }) => {
      // Keep the HTTP status: CoreEvents stops reconnecting on 404/403 only if it can see it.
      if (!data) throw builderSessionError(error, status)
      data.expiresAt = Date.now() + Math.max(1, data.expiresIn) * 1_000
      cache!.session = data
      logCorePhase('project session response')
      sessionOpenTimer({ tenantId, status: 'connected' })
      return data
    }).catch((error) => {
      sessionOpenTimer({ tenantId, status: 'failed', error: error instanceof Error ? error.message : String(error) })
      throw error
    }).finally(() => { if (cache!.pending === pending) cache!.pending = undefined })
    cache.pending = pending
    return pending
  }
  const invokeCoreSettingsRpc = useCallback(async <T,>(channel: string, args: unknown[] = []): Promise<T> => {
    const tenantId = activeStore?.id
    if (!tenantId || coreTenantRef.current !== tenantId) {
      throw new Error('Open the active store in Agent before changing Core settings.')
    }
    const client = coreClientRef.current
    const runtime = coreRuntimeRef.current
    if (!client || !runtime) {
      throw new Error('The active Core workspace is not connected yet. Reconnect it in Agent, then retry.')
    }
    return client.invoke<T>(channel, args, runtime)
  }, [activeStore?.id])
  const coreSettingsApi = useMemo<CoreSettingsApi>(() => ({
    isConnected: Boolean(coreConnected && coreRuntimeRef.current && coreTenantRef.current === activeStore?.id),
    getAgentTools: () => invokeCoreSettingsRpc<CoreAgentTool[]>('agent-tool:get-tools'),
    setAgentToolConsent: (toolName: string, consent: AgentToolConsent) =>
      invokeCoreSettingsRpc<void>('agent-tool:set-consent', [{ toolName, consent }]),
    getAdvancedSettings: () =>
      invokeCoreSettingsRpc<WebAdvancedSettings>('get-web-advanced-settings'),
    updateAdvancedSettings: (patch: Partial<WebAdvancedSettings>) =>
      invokeCoreSettingsRpc<WebAdvancedSettings>('set-web-advanced-settings', [patch]),
  }), [activeStore?.id, coreConnected, invokeCoreSettingsRpc])
  useEffect(() => {
    const runtime = coreRuntimeRef.current
    const client = coreClientRef.current
    if (!coreConnected || !runtime || !client || !activeStore?.id) return

    const syncSavedSettings = async () => {
      const failures: string[] = []
      try {
        const consents = JSON.parse(localStorage.getItem(CORE_AGENT_CONSENTS_KEY) ?? '{}') as Record<string, AgentToolConsent>
        for (const [toolName, consent] of Object.entries(consents)) {
          await client.invoke<void>('agent-tool:set-consent', [{ toolName, consent }], runtime)
        }
      } catch {
        failures.push('agent permissions')
      }
      try {
        const advanced = JSON.parse(localStorage.getItem(CORE_ADVANCED_SETTINGS_KEY) ?? 'null') as Partial<WebAdvancedSettings> | null
        if (advanced) await client.invoke<WebAdvancedSettings>('set-web-advanced-settings', [advanced], runtime)
      } catch {
        failures.push('advanced settings')
      }
      // Keep the permissions list current without the merchant opening the panel: cache Core's live tool list.
      try {
        const live = await client.invoke<CoreAgentTool[]>('agent-tool:get-tools', [], runtime)
        if (Array.isArray(live) && live.length) localStorage.setItem(CORE_AGENT_TOOLS_CACHE_KEY, JSON.stringify(live))
      } catch { /* the bundled catalog keeps the panel populated */ }
      if (failures.length) {
        console.warn('[settings] Browser preferences could not sync to Core', {
          projectId: activeStore.id,
          categories: failures,
        })
      }
    }

    void syncSavedSettings()
  }, [activeStore?.id, coreConnected])
  const [coreTodos, setCoreTodos] = useState<{ chatId: number; todos: CoreTodo[] } | null>(null)
  const coreTodosRef = useRef<{ chatId: number; todos: CoreTodo[] } | null>(null)
  const coreTodoProgressRef = useRef<{
    runId: string
    chatId: number
    requestedStatuses: Map<string, CoreTodoStatus>
    fileWrittenTodoIds: Set<string>
    currentTodoId?: string
    buildPassed: boolean
    browserQaPassed: boolean
    snapshotPersisted: boolean
  }>()
  const [coreTodoOutcomeState, setCoreTodoOutcomeState] = useState<{ runId: string; chatId: number; outcome: CoreTodoRunOutcome } | null>(null)
  const [coreBlueprint, setCoreBlueprint] = useState<CoreBlueprint | null>(null)
  const [workflowBlueprint, setWorkflowBlueprint] = useState<CoreBlueprint | null>(null)
  const autoApproveAttemptedRef = useRef(new Set<number>())
  const blueprintApprovalInFlightRef = useRef(false)
  const [coreBlueprintApprovalError, setCoreBlueprintApprovalError] = useState('')
  const [coreBlueprintName, setCoreBlueprintName] = useState('')
  const coreBlueprintRef = useRef<CoreBlueprint | null>(null)
  const coreLastPromptRef = useRef<{ text: string; mode: 'build' | 'plan' | 'chat'; store?: StoreData } | null>(null)
  const [agentStreamPhase, setAgentStreamPhase] = useState<'idle' | 'submitted' | 'narrating' | 'asking' | 'planReady' | 'building' | 'verifying' | 'ready' | 'error'>('idle')
  const agentStreamPhaseRef = useRef(agentStreamPhase)
  useEffect(() => { agentStreamPhaseRef.current = agentStreamPhase }, [agentStreamPhase])
  const agentTimingRef = useRef<{ sentAt?: number; firstNarrationLogged?: boolean; answeredAt?: number }>({})
  const logAgentTiming = (phase: string, at = Date.now()) => {
    console.info('[agent-stream-timing]', JSON.stringify({ projectId: activeStore?.id ?? coreTenantRef.current ?? null, phase, localTime: new Date(at).toLocaleString(), at: new Date(at).toISOString(), ...(agentTimingRef.current.sentAt ? { sinceSendMs: at - agentTimingRef.current.sentAt } : {}), ...(phase === 'build_started' && agentTimingRef.current.answeredAt ? { answerToBuildMs: at - agentTimingRef.current.answeredAt } : {}) }))
    setClientRunSteps((current) => [...current.filter((step) => step.id !== `timing:${phase}`), { id: `timing:${phase}`, label: phase.replaceAll('_', ' '), at, source: 'client' }])
  }

  const respondToCoreQuestionnaireRef = useRef<(answers: Record<string, string> | null) => Promise<void>>(async () => undefined)
  const respondToCoreQuestionnaire = async (answers: Record<string, string> | null) => {
    const questionnaire = coreQuestionnaire
    const client = coreClientRef.current
    const runtime = coreRuntimeRef.current
    if (questionnaire?.generationError) {
      coreQuestionnaireRef.current = null
      setCoreQuestionnaire(null)
      if (answers === null) {
        await persistRunEventRef.current('questionnaire.skipped', 'understand', 'running', {
          requestId: questionnaire.requestId,
          reason: 'USER_SKIPPED_AFTER_GENERATION_FAILURE',
        })
        const last = coreLastPromptRef.current
        if (last?.store) {
          void runCorePrompt(
            'Skip the project questions and continue from my original request without assuming preferences.',
            last.mode,
            last.store,
            [],
            false,
            true,
          )
        }
      }
      return
    }
    if (questionnaire?.requestId === 'pre-plan') {
      // Skip accepts Seltra's picks; the run continues either way, nothing here waits on the sandbox.
      const picked = answers ?? Object.fromEntries(questionnaire.questions.flatMap((question) => question.options?.length ? [[question.id, question.options[0]]] : []))
      const cleaned = Object.fromEntries(Object.entries(picked).filter(([, value]) => typeof value === 'string' && value.trim()))
      preAnswersRef.current = Object.keys(cleaned).length ? cleaned : null
      preAnsweredRef.current = Boolean(preAnswersRef.current)
      coreQuestionnaireRef.current = null
      setCoreQuestionnaire(null)
      setAgentStreamPhase('narrating')
      logCorePhase(prePlanRef.current ? 'pre-plan answered' : 'pre-plan answered (no waiter)')
      prePlanRef.current?.resolve(preAnswersRef.current)
      return
    }
    if (questionnaire?.requestId === 'replay-question') {
      if (answers !== null) {
        replayAnswersRef.current = answers
        replayAnswerResolveRef.current?.()
        replayAnswerResolveRef.current = null
      }
      return
    }
    // "Skip" used to send no answers at all, which ended the agent's turn with no blueprint. Treat it as
    // accepting Seltra's pick (the preselected first option) for every question that has options.
    const skipped = answers === null
    if (answers === null && questionnaire?.questions.length) {
      const defaults = Object.fromEntries(questionnaire.questions.flatMap((question) => question.options?.length ? [[question.id, question.options[0]]] : []))
      if (Object.keys(defaults).length) answers = defaults
    }
    if (!questionnaire || !client || !runtime || coreQuestionnaireInFlightRef.current.has(questionnaire.requestId)) return
    coreQuestionnaireInFlightRef.current.add(questionnaire.requestId)
    setCoreQuestionnaire({ ...questionnaire, isResponding: true })
    if (answers !== null) {
      agentTimingRef.current.answeredAt = Date.now()
      logAgentTiming('questionnaire_answered', agentTimingRef.current.answeredAt)
      setSending(true)
      setAgentStreamPhase('narrating')
      setCoreStartupStatus('')
      coreMessageRef.current = undefined
      const saidBeforeAnswers = saveSaidSoFar()
      coreReplyShownOffsetRef.current = coreReplyRef.current.length
      coreReplyShownPrefixRef.current = coreReplyRef.current
      // The answers are the merchant's turn: they go into the conversation where they were given (before the reply
      // they lead to) and are saved with it, instead of a card drawn below everything.
      const answered = answers
      const answerText = ['Your answers', ...questionnaire.questions.map((item) => {
        const answer = answered[item.id] || 'No answer'
        return `- ${item.question} ${skipped ? `${answer} (Seltra's pick)` : answer}`
      })].join('\n')
      const answerMode = coreLastPromptRef.current?.mode
      setMsgs((current) => [...current, { role: 'user', content: answerText, createdAt: new Date().toISOString(), ...(answerMode ? { mode: answerMode } : {}) }])
      // In this order, so the question comes before its answers when reopened.
      const conversationId = coreDashboardConversationRef.current
      void saidBeforeAnswers.finally(() => saveMessage(conversationId, 'user', answerText, answerMode))
    }
    try {
      await client.invoke('user-input:respond', [{ requestId: questionnaire.requestId, response: { kind: 'questionnaire', answers } }], runtime)
      if (answers === null) {
        await persistRunEventRef.current('questionnaire.skipped', 'understand', 'running', {
          requestId: questionnaire.requestId,
          reason: 'USER_SKIPPED',
        })
        coreQuestionnaireRef.current = null
        setCoreQuestionnaire(null)
      } else {
        for (const question of questionnaire.questions) {
          await persistRunEventRef.current('questionnaire.answered', 'understand', 'running', {
            requestId: questionnaire.requestId,
            questionId: question.id,
            question: question.question,
            shapes: question.shapes,
            answer: answers[question.id] ?? '',
            answers: { [question.id]: answers[question.id] ?? '' },
          })
        }
        setCoreStartupStatus('')
      }
    } catch {
      setCoreQuestionnaire((current) => current?.requestId === questionnaire.requestId ? { ...current, isResponding: false } : current)
      setSending(false)
      setCoreStartupStatus('')
      console.warn('[agent-stream] questionnaire response failed')
      toast.error('Your answers could not be sent. Please try again.')
    } finally {
      coreQuestionnaireInFlightRef.current.delete(questionnaire.requestId)
    }
  }

  const respondToCorePendingInput = async (
    requestId: string,
    decision: 'accept-once' | 'decline',
  ) => {
    const pending = corePendingInputsRef.current.find(
      (item) => item.requestId === requestId,
    )
    const client = coreClientRef.current
    const runtime = coreRuntimeRef.current
    if (
      !pending ||
      pending.isResponding ||
      (pending.kind !== 'agent-consent' && pending.kind !== 'mcp-consent') ||
      !client ||
      !runtime
    ) {
      return
    }

    updateCorePendingInputs((current) =>
      current.map((item) =>
        item.requestId === requestId ? { ...item, isResponding: true } : item,
      ),
    )
    try {
      await client.invoke(
        'user-input:respond',
        [{ requestId, response: { kind: pending.kind, decision } }],
        runtime,
      )
    } catch (error) {
      updateCorePendingInputs((current) =>
        current.map((item) =>
          item.requestId === requestId ? { ...item, isResponding: false } : item,
        ),
      )
      console.warn('[agent-stream] user-input response failed', {
        requestId,
        kind: pending.kind,
        error,
      })
      toast.error('Your response could not be sent. Please try again.')
    }
  }

  const loadCoreGeneratedAsset = useCallback(async (assetPath: string) => {
    const fileName = assetPath.replace(/\\/g, '/').split('/').at(-1)
    const client = coreClientRef.current
    const runtime = coreRuntimeRef.current
    const appId = coreAppRef.current
    if (!fileName || !client || !runtime || !appId) throw new Error('Core asset is unavailable.')
    const result = await client.invoke<{ mimeType: string; base64: string }>('get-media-file-data', [{ appId, fileName }], runtime)
    return `data:${result.mimeType};base64,${result.base64}`
  }, [])

  // quiet: an automatic attempt that will be retried; it neither shows the error card nor a toast.
  const approveCoreBlueprint = async (options?: { quiet?: boolean }) => {
    if (blueprintApprovalInFlightRef.current) return
    const blueprint = coreBlueprint
    const client = coreClientRef.current
    let runtime = coreRuntimeRef.current
    const appId = coreAppRef.current
    if (!blueprint || !client || !appId || blueprint.chatId !== coreChatRef.current) throw new Error('The Core app plan is no longer active. Reopen the workspace and try again.')
    corePromptInFlightRef.current = true
    blueprintApprovalInFlightRef.current = true
    setCoreBlueprintApprovalError('')
    logCorePhase('Approve clicked')
    logAgentTiming('build_started')
    dispatchWorkbench({ type: 'build-started' })
    captureWorkbenchEvent({ type: 'build-started' })
    setPreviewOpen(true)
    setSidebarOpen(false)
    const chatId = blueprint.chatId
    const name = coreBlueprintName.trim() || blueprint.appName
    let finalAppName = name
    const approvalKey = `seltra:core:blueprint-approved:${activeStore?.id ?? ''}`
    const alreadyApproved = localStorage.getItem(approvalKey) === '1'
    setSending(true)
    setAgentStreamPhase('building')
    setCoreStartupStatus('Building your app')
    try {
      if (!runtime) {
        setCoreStartupStatus('Restoring workspace')
        coreEventsRef.current?.retryNow()
        const restoreStartedAt = Date.now()
        while (!coreRuntimeRef.current && Date.now() - restoreStartedAt < CORE_RUNTIME_CONNECTION_TIMEOUT_MS) await new Promise((resolve) => setTimeout(resolve, 100))
        runtime = coreRuntimeRef.current
      }
      if (!runtime) throw new Error('Seltra could not restore the project connection. Retry approval to continue.')
      const activeRuntime = runtime
      if (!alreadyApproved) {
        setCoreStartupStatus('Building your app')
        const app = await client.invoke<{ name: string; path: string }>('get-app', [appId], activeRuntime)
        const currentFolder = app.path.split(/[\\/]/).filter(Boolean).at(-1)
        if (!currentFolder) throw new Error('The Core app folder is unavailable.')
        if (name !== app.name) {
          const renamed = await client.invoke<{ name: string }>('rename-app', [{ appId, appName: name, appPath: currentFolder, autoResolveConflicts: true }], activeRuntime)
          finalAppName = renamed.name
          setCoreBlueprint((current) => current?.chatId === chatId ? { ...current, appName: renamed.name } : current)
        }
        await client.invoke('app-blueprint:edit-field', [{ chatId, field: 'appName', value: finalAppName }], activeRuntime)
        // New Core projects already start from the React scaffold. Avoid
        // rewriting that same scaffold during approval: doing so swaps the
        // app directory and can force the preview process to restart.
        if (blueprint.templateId !== 'react') {
          setCoreStartupStatus('Updating your app files')
          await client.invoke('apply-app-template', [{ appId, templateId: blueprint.templateId, chatId }], activeRuntime)
          logCorePhase('apply-app-template done')
        }
        if (blueprint.themeId !== 'default') {
          setCoreStartupStatus('Updating your app style')
          await client.invoke('set-app-theme', [{ appId, themeId: blueprint.themeId }], activeRuntime)
        }
        await client.invoke('app-blueprint:approve', [{ chatId }], activeRuntime)
        // Persist only after Core confirms approval. Retrying a failed follow-up
        // must not reapply a template and overwrite work already in the app.
        localStorage.setItem(approvalKey, '1')
      }
      coreBuildActiveRef.current = true
      startDevServerRef.current(activeRuntime, appId)

      const photoSlots = blueprintPhotoSlots(blueprint.visuals ?? [])
      const assetMarkup = new Map(photoSlots.map((slot) => [slot.slot, generatedAssetMarkup(slot.prompt, undefined, 'pending')]))
      const assetStartedAt = new Map<string, number>()
      let assetMessageIndex = -1
      if (photoSlots.length) {
        setMsgs((current) => {
          assetMessageIndex = current.length
          coreMessageRef.current = assetMessageIndex
          return [...current, { role: 'assistant', content: [...assetMarkup.values()].join('\n') }]
        })
      }
      const updateAssetTile = (slot: { slot: string; prompt: string }, state: 'generating' | 'generated' | 'fallback' | 'skipped' | 'failed', path?: string, error?: string, source?: { provider: 'pexels' | 'pixabay' | 'unsplash'; attribution: string }) => {
        const markup = generatedAssetMarkup(slot.prompt, path, state === 'generating' ? 'pending' : state === 'skipped' || state === 'failed' || state === 'fallback' ? 'failed' : 'finished')
        assetMarkup.set(slot.slot, markup)
        console.info('[asset_generated]', JSON.stringify({ slot: slot.slot, url: path ?? null, status: state }))
        if (state === 'generating') assetStartedAt.set(slot.slot, Date.now())
        if (state === 'generated') coreImageFallbacksRef.current.delete(slot.slot)
        if (state === 'fallback' || state === 'failed' || state === 'skipped') coreImageFallbacksRef.current.add(slot.slot)
        const safeError = error?.replace(/Bearer\s+\S+/gi, 'Bearer [redacted]').replace(/((?:token|secret|password|authorization|api[_-]?key)\s*[=:]\s*)[^\s,;]+/gi, '$1[redacted]').slice(0, 500)
        const failureCode = safeError?.match(/\b(OUT_OF_CREDITS|CREDIT_IDENTITY_[A-Z_]+|RATE_LIMITED|image_providers_failed|UPSTREAM_TIMEOUT|IMAGE_HTTP_\d+)\b/)?.[1]
        const failureMessage = safeError?.replace(/^(?:OUT_OF_CREDITS|CREDIT_IDENTITY_[A-Z_]+|RATE_LIMITED|image_providers_failed|UPSTREAM_TIMEOUT|IMAGE_HTTP_\d+):\s*/i, '')
        const eventPayload = { appId: coreAppRef.current, slot: slot.slot, prompt: slot.prompt, state, url: path ?? null, ...(safeError ? { error: safeError, ...(failureCode ? { code: failureCode } : {}), ...(failureMessage ? { message: failureMessage } : {}) } : {}), ...(source ? { source: source.provider, attribution: source.attribution } : {}) }
        const eventType = state === 'generated' ? 'asset.generated' : state === 'failed' || state === 'skipped' ? 'asset.failed' : 'asset.updated'
        void persistRunEventRef.current(eventType, 'preparing', 'running', eventPayload)
        if (assetMessageIndex >= 0) setMsgs((current) => current.map((message, index) => index === assetMessageIndex ? { ...message, content: [...assetMarkup.values()].join('\n') } : message))
      }
      // One subscription for the whole image step. Every subscribe answers with the full job list, and that list
      // grows with each attempt; subscribing per image is what pushed a failing build past the socket's 4 MB limit.
      // The jobs machine accepts a stale revision, so only a replaced actor (runtime restart) needs a new one.
      const imageMachine = { protocolVersion: 1, machineId: 'image_generation', encodedKey: { scope: 'jobs' } }
      let imageActor: Promise<{ actorInstanceId: string; revision: number }> | undefined
      const subscribeImageActor = (fresh = false) => {
        if (fresh || !imageActor) {
          imageActor = client.invoke<{ actorInstanceId: string; revision: number }>('distributed-machine:subscribe', [imageMachine], activeRuntime)
          imageActor.catch(() => { imageActor = undefined })
        }
        return imageActor
      }
      const generateImage = async (slot: { slot: string; prompt: string }) => {
        const machine = imageMachine
        const requestId = crypto.randomUUID()
        const operationId = crypto.randomUUID()
        const jobId = crypto.randomUUID()
        const submit = async (actor: { actorInstanceId: string; revision: number }) => client.invoke<{ kind: string; reason?: string }>('distributed-machine:dispatch', [{ ...machine, expectedActorInstanceId: actor.actorInstanceId, expectedRevision: actor.revision, messageId: crypto.randomUUID(), encodedEvent: { type: 'SUBMIT', requestId, operationId, job: { id: jobId, startedAt: Date.now(), prompt: slot.prompt, themeMode: 'plain', targetAppId: appId, targetAppName: finalAppName, source: 'chat', assetSlot: slot.slot } } }], activeRuntime)
        let receipt = await submit(await subscribeImageActor())
        if (receipt.kind === 'rejected' && receipt.reason === 'stale-actor') receipt = await submit(await subscribeImageActor(true))
        if (receipt.kind !== 'applied' && receipt.kind !== 'replayed') {
          console.warn('[asset] image_generation SUBMIT rejected', { slot: slot.slot, receipt })
          throw new Error(`image_generation rejected (${receipt.kind}): ${receipt.reason ?? 'no reason'} ${JSON.stringify(receipt).slice(0, 400)}`)
        }
        const outcome = await client.invoke<{ kind: string; result?: { fileName: string; publicAssetPath?: string }; message?: string }>('image-generation:wait-for-operation', [{ requestId }], activeRuntime)
        if (outcome.kind !== 'succeeded' || !outcome.result?.fileName || !outcome.result.publicAssetPath) throw new Error(outcome.message || (outcome.kind === 'succeeded' ? 'Core generated the image but did not save it under public/assets.' : `Core image generation ended as ${outcome.kind}.`))
        return { fileName: outcome.result.fileName, publicAssetPath: outcome.result.publicAssetPath }
      }
      const saveGeneratedImage = async (slot: { slot: string }, generated: { publicAssetPath?: string }) => {
        if (!generated.publicAssetPath) throw new Error(`Core did not save ${slot.slot} to public assets.`)
        return generated.publicAssetPath
      }
      const generateStockImage = async (slot: { slot: string; prompt: string }) => {
        // A dropped connection (dev proxy reset, backend restart) or a 5xx/429 is transient: retry twice before giving up.
        let response = await apiFetch<{ base64: string; mimeType: 'image/jpeg' | 'image/png' | 'image/webp'; provider: 'pexels' | 'pixabay' | 'unsplash'; attribution: string }>(
          `/api/v5/builder/apps/${appId}/assets/${encodeURIComponent(slot.slot)}/stock`,
          { method: 'POST', body: JSON.stringify({ tenantId: activeStore?.id ?? '', prompt: slot.prompt }) },
        )
        for (let attempt = 1; attempt <= 2 && response.error && (!response.status || response.status >= 500 || response.status === 429); attempt += 1) {
          await new Promise((resolve) => window.setTimeout(resolve, 800 * attempt))
          response = await apiFetch<typeof response.data & object>(
            `/api/v5/builder/apps/${appId}/assets/${encodeURIComponent(slot.slot)}/stock`,
            { method: 'POST', body: JSON.stringify({ tenantId: activeStore?.id ?? '', prompt: slot.prompt }) },
          ) as typeof response
        }
        if (response.error || !response.data) throw new Error(response.error || 'Stock image sourcing returned no image.')
        const saved = await client.invoke<{ publicAssetPath: string }>('image-generation:save-blueprint-image', [{
          targetAppId: appId, assetSlot: slot.slot, prompt: slot.prompt,
          mimeType: response.data.mimeType, base64: response.data.base64,
        }], activeRuntime)
        if (!saved.publicAssetPath) throw new Error('Core did not save the stock image to public assets.')
        return { ...response.data, publicAssetPath: saved.publicAssetPath }
      }
      const saveStockImage = async (slot: { slot: string }, generated: { publicAssetPath?: string }) => {
        if (!generated.publicAssetPath) throw new Error(`Core did not save stock image ${slot.slot} to public assets.`)
        return generated.publicAssetPath
      }
      coreRetryAssetRef.current = async (prompt) => {
        const slot = photoSlots.find((asset) => asset.prompt === prompt)
        if (!slot) throw new Error('This generated image is no longer available to retry.')
        const persistRetryResult = async (result: { status: 'generated' | 'failed'; url?: string; error?: string; source?: 'pexels' | 'pixabay' | 'unsplash'; attribution?: string }) => {
          const response = await apiFetch(`/api/v5/builder/apps/${appId}/assets/${encodeURIComponent(slot.slot)}/result`, {
            method: 'POST',
            body: JSON.stringify({ tenantId: activeStore?.id ?? '', ...result }),
          })
          if (response.error) throw new Error(response.error)
        }
        const { error } = await apiFetch(`/api/v5/builder/apps/${appId}/assets/${encodeURIComponent(slot.slot)}/retry`, {
          method: 'POST',
          body: JSON.stringify({ tenantId: activeStore?.id ?? '', prompt: slot.prompt }),
        })
        if (error) throw new Error(error)
        updateAssetTile(slot, 'generating')
        try {
          let generated: { publicAssetPath?: string; provider?: 'pexels' | 'pixabay' | 'unsplash'; attribution?: string }
          let source: { provider: 'pexels' | 'pixabay' | 'unsplash'; attribution: string } | undefined
          try {
            generated = await generateImage(slot)
          } catch (generationError) {
            const detail = generationError instanceof Error ? generationError.message : String(generationError)
            try {
              generated = await generateStockImage(slot)
              if (!generated.provider || !generated.attribution) throw new Error('Stock provider attribution is missing.')
              source = { provider: generated.provider, attribution: generated.attribution }
            } catch (stockError) {
              const stockDetail = stockError instanceof Error ? stockError.message : String(stockError)
              throw new Error(`${detail} Stock fallback failed: ${stockDetail}`)
            }
          }
          const path = source ? await saveStockImage(slot, generated) : await saveGeneratedImage(slot, generated)
          const sync = await client.syncNow()
          if (sync.verified !== true) throw new Error('The regenerated image could not be verified in the saved workspace.')
          await persistRetryResult({ status: 'generated', url: path, ...(source ? { source: source.provider, attribution: source.attribution } : {}) })
          updateAssetTile(slot, 'generated', path, undefined, source)
        } catch (error) {
          let detail = error instanceof Error ? error.message : String(error)
          try {
            await persistRetryResult({ status: 'failed', error: detail })
          } catch (persistError) {
            const persistenceDetail = persistError instanceof Error ? persistError.message : String(persistError)
            console.warn('[builder] Could not persist regenerated image outcome', { appId, slot: slot.slot, persistenceDetail })
            detail = `${detail} Asset status could not be saved: ${persistenceDetail}`
          }
          updateAssetTile(slot, 'failed', undefined, detail)
          toast.error(`Could not regenerate this visual: ${detail}`)
          throw new Error(detail)
        }
      }
      // The thread this build belongs to; the merchant may open another one while the images are being made.
      const assetConversationId = coreDashboardConversationRef.current
      const parallelBuild = await generateBlueprintPhotoAssetsParallel(blueprint.visuals ?? [], {
        context: {
          appName: finalAppName,
          userPrompt: blueprint.userPrompt,
          designDirection: blueprint.designDirection,
          primaryColor: blueprint.primaryColor,
          questionnaireAnswers: coreQuestionnaireSummary ?? [],
        },
        timeoutMs: 60_000,
        onTransition: (slot, state, path, error) => updateAssetTile(slot, state, path, error),
        onFailure: (slot, stage, error) => {
          if (stage === 'image_generation') return
          const safeError = error.replace(/Bearer\s+\S+/gi, '******').replace(/((?:token|secret|password|authorization|api[_-]?key)\s*[=:]\s*)[^\s,;]+/gi, '$1[redacted]').slice(0, 240)
          const status = safeError.match(/\bHTTP\s+(\d{3})\b/i)?.[1]
          void persistRunEventRef.current('asset.failed', 'preparing', 'running', {
            appId: coreAppRef.current, slot: slot.slot, prompt: slot.prompt, state: 'failed',
            stage, error: safeError, bodySnippet: safeError,
            ...(status ? { httpStatus: Number(status) } : {}),
            model: stage === 'stock_sourcing' ? 'stock-provider-chain' : stage,
            ms: Math.max(0, Date.now() - (assetStartedAt.get(slot.slot) ?? Date.now())),
          })
        },
        generate: generateImage,
        saveGenerated: saveGeneratedImage,
        fallback: generateStockImage,
        saveFallback: saveStockImage,
        fallbackSource: (asset) => ({ provider: asset.provider, attribution: asset.attribution }),
      }, async (generatedAssets) => {
      const visuals = blueprint.visuals?.length ? blueprint.visuals.map((visual) => `- ${visual.type}: ${visual.description}\n  Prompt: ${visual.prompt}`).join('\n') : 'No visuals planned'
      const { readyAssets, missingSlots } = projectBlueprintAssetManifest(generatedAssets, photoSlots)
      const assetManifest = readyAssets.map(({ slot, path }) => `- ${slot}: ${path}`).join('\n') || 'none'
      const missingManifest = missingSlots.map((slot) => `- ${slot.slot}: ${slot.prompt}`).join('\n')
      const photoPolicy = missingSlots.length
        ? 'Photo slots listed under "Photo slots not pre-generated" have no image yet. Use manifest paths exactly for the ones that exist. For missing slots, if generate_image is available, generate and copy each result into public/assets; otherwise use a neutral on-brand gradient block with no text. Never use data: URIs or remote hotlinks. State which slots remain missing.'
        : 'Core is generating and saving the planned photo rasters right now, in parallel with your work; each file appears at its manifest path within about a minute. Use only the exact public paths in the manifest. Do not call generate_image, use remote hotlinks, or substitute SVGs or gradients for photography. Keep SVG for logos, icons, and vector decoration. Do not run the final build or the browser check until list_files shows every manifest path under public/assets. Verification fails if any manifest path is missing or unreferenced.'
      const prompt = ['The app blueprint has been approved. Please build the app based on the following approved blueprint.', 'This is a multi-step build: immediately use Core’s update_todos tool to create one stable 6-9 item implementation checklist derived from the approved blueprint before editing files. Update the same list as work proceeds. Mark an item in progress when you start it; only mark implementation items complete after their files have been written, and mark the final build/QA item complete only after the build succeeds and browser QA passes. Do not add preview, workspace-sync, or save phases as todos; Seltra reports those as separate run phases. The first todo and first edits must create a runnable storefront shell in App.tsx and pages/Index.tsx, with a real navigation bar, hero and section placeholders, and footer; start the preview and verify that shell before doing data-heavy product/catalog work. Continue implementation in this same turn; do not stop after writing the plan.', 'Before declaring completion, inspect the actual project files, resolve every planned page in the app router, and verify navigation destinations. Implement every page promised by the blueprint; a page file that is not imported and routed does not count as complete. Run the project build and fix import, compile, and browser-visible runtime errors before marking the build complete.', photoPolicy, '', `App Name: ${finalAppName}`, `Template: ${blueprint.templateId}`, `Theme: ${blueprint.themeId}`, `Primary Color: ${blueprint.primaryColor}`, `Design Direction: ${blueprint.designDirection}`, '', 'Visual Assets:', visuals, '', 'Generated photo asset manifest:', assetManifest, '', 'Photo slots not pre-generated:', missingManifest || 'none', '', `Original Prompt: ${blueprint.userPrompt}`].join('\n')
      coreAppSourceWrittenRef.current = false
      coreSourceEditsRef.current = 0
      const machine = { protocolVersion: 1, machineId: 'chat_stream', encodedKey: { chatId } }
      setCoreStartupStatus('Building your app')
      const actor = await client.invoke<{ actorInstanceId: string; revision: number; encodedState: { stopPolicyVersion?: number } }>('distributed-machine:subscribe', [machine], activeRuntime)
      const dispatchKey = `${approvalKey}:attempt:${chatId}`
      const storedDispatchIdentity = (() => {
        try { return JSON.parse(localStorage.getItem(dispatchKey) || 'null') as { operationId?: string; intentId?: string; messageId?: string } | null } catch { return null }
      })()
      const dispatchIdentity = storedDispatchIdentity?.operationId && storedDispatchIdentity.intentId && storedDispatchIdentity.messageId
        ? storedDispatchIdentity as { operationId: string; intentId: string; messageId: string }
        : { operationId: crypto.randomUUID(), intentId: crypto.randomUUID(), messageId: crypto.randomUUID() }
      if (!storedDispatchIdentity?.operationId || !storedDispatchIdentity.intentId || !storedDispatchIdentity.messageId) localStorage.setItem(dispatchKey, JSON.stringify(dispatchIdentity))
      const { operationId, intentId, messageId } = dispatchIdentity
      const intent = { schemaVersion: 1, intentId, chatId, appId, invocationRef: { kind: 'chat-stream', entityKey: chatId, operationId }, prompt, redo: false, attachments: [], selectedComponents: [], requestedChatMode: 'build' }
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(intent))))
      const payloadHash = Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('')
      coreIntentRef.current = intentId
      coreCompletedIntentRef.current = undefined
      void saveSaidSoFar()
      coreReplyRef.current = ''; coreReplyShownOffsetRef.current = 0; corePlanTextRef.current = ''; corePlanSavedRef.current = false
      shouldFollowStreamRef.current = true
      setMsgs((current) => {
        // The merchant's request is already in the thread (it started this plan), so approval adds only the
        // assistant turn. Re-adding the prompt showed it twice.
        coreMessageRef.current = current.length
        return [...current, { role: 'assistant', content: '' }]
      })
      setAgentStreamPhase('building')
      setCoreStartupStatus('Building your app')
      setCorePreviewUrl('')
      const receipt = await client.invoke<{ kind: string; reason?: string }>('distributed-machine:dispatch', [{ ...machine, expectedActorInstanceId: actor.actorInstanceId, expectedRevision: actor.revision, messageId, encodedEvent: { type: 'SUBMIT', intent: { ...intent, payloadHash }, observedStopPolicyVersion: actor.encodedState.stopPolicyVersion ?? 0 } }], activeRuntime)
      if (receipt.kind !== 'applied' && receipt.kind !== 'replayed') throw new Error(receipt.reason || `Core did not start the approved build (${receipt.kind}).`)
      setCoreBlueprint(null)
      coreBlueprintRef.current = null
      corePromptInFlightRef.current = false
      blueprintApprovalInFlightRef.current = false
      toast.success('Blueprint approved. Seltra is building your app.')
      })
      // The image grid is its own message; without this it is gone when the project is reopened. Saved here, once
      // every tile has its outcome: the build starts while the images are still being made.
      if (assetMarkup.size) void saveMessage(assetConversationId, 'assistant', [...assetMarkup.values()].join('\n'), 'build')
      if (parallelBuild.mismatched.length) {
        // Failures are already recorded one by one (asset.failed). A photo saved under another name, or one that could not be made,
        // means the agent's reference may point at a missing file; the build's own verification will flag it.
        console.warn('[builder] Some planned photos were not saved at their expected paths', parallelBuild.mismatched)
        toast.message(`${parallelBuild.mismatched.length} planned photo${parallelBuild.mismatched.length === 1 ? '' : 's'} could not be saved as planned. Seltra will check this before finishing.`)
      }
    } catch (error) {
      corePromptInFlightRef.current = false
      blueprintApprovalInFlightRef.current = false
      setSending(false)
      setCoreStartupStatus('')
      console.warn('[agent-stream] blueprint approval failed')
      if (!options?.quiet) {
        setAgentStreamPhase('error')
        setCoreBlueprintApprovalError('Seltra could not start the build. Your plan is saved; retry approval to continue.')
        toast.error('Seltra could not start the build. Retry from the plan.')
      }
      throw error
    }
  }

  const retryCoreConnection = () => {
    const client = coreClientRef.current
    const events = coreEventsRef.current
    if (!client || !events) {
      setCoreGatewayError('Seltra could not connect to this project. Please retry.')
      return
    }
    setCoreGatewayError('')
    events.retryNow()
  }

  const recoverCorePreview = useCallback(async () => {
    const client = coreClientRef.current
    const runtime = coreRuntimeRef.current
    const appId = coreAppRef.current
    if (!client || !runtime || !appId || previewRecoveryInFlightRef.current) return
    previewRecoveryInFlightRef.current = true
    previewUrlAtRecoveryRef.current = corePreviewUrl
    setPreviewRecovering(true)
    setPreviewRecoveryError('')
    if (previewRecoveryTimeoutRef.current) clearTimeout(previewRecoveryTimeoutRef.current)
    previewRecoveryTimeoutRef.current = setTimeout(() => {
      previewRecoveryInFlightRef.current = false
      setPreviewRecovering(false)
      setPreviewRecoveryError('Preview is taking longer than expected. Try reconnecting.')
    }, 15_000)
    try {
      previewProbeUrlRef.current = ''
      const machine = { protocolVersion: 1, machineId: 'app_run', encodedKey: { appId } }
      const actor = await client.invoke<{ actorInstanceId: string; revision: number }>('distributed-machine:subscribe', [machine], runtime)
      await client.invoke('select-app-for-preview', [{ appId }], runtime)
      const receipt = await client.invoke<{ kind: string; reason?: string }>('distributed-machine:dispatch', [{ ...machine, expectedActorInstanceId: actor.actorInstanceId, expectedRevision: actor.revision, messageId: crypto.randomUUID(), encodedEvent: { type: 'START', operationId: crypto.randomUUID(), startedAt: Date.now(), expectedRevision: actor.revision } }], runtime)
      if (receipt.kind !== 'applied' && receipt.kind !== 'replayed') throw new Error(receipt.reason || 'Core could not refresh preview access.')
    } catch (error) {
      if (previewRecoveryTimeoutRef.current) clearTimeout(previewRecoveryTimeoutRef.current)
      previewRecoveryTimeoutRef.current = null
      previewRecoveryInFlightRef.current = false
      setPreviewRecovering(false)
      console.warn('[agent-stream] preview reconnect failed')
      setPreviewRecoveryError('Seltra could not reconnect to the preview. Try again.')
    }
  }, [corePreviewUrl])

  useEffect(() => {
    setCorePreviewLoaded(false)
  }, [corePreviewUrl, previewReloadKey])

  // What Seltra said before stopping to ask (or before the build takes over the reply) is part of the conversation
  // too; without this a reopened project starts at the merchant's answers. Prose only: the cards redraw themselves.
  const saveSaidSoFar = async () => {
    const said = proseOf(projectAssistantStreamText(unshownReply(coreReplyRef.current, coreReplyShownOffsetRef.current, coreReplyShownPrefixRef.current)))
    const key = `${coreDashboardConversationRef.current}:${said}`
    if (!said || key === savedSaidRef.current || corePlanSavedRef.current) return
    savedSaidRef.current = key
    await saveMessage(coreDashboardConversationRef.current, 'assistant', said, coreLastPromptRef.current?.mode)
  }

  const updateCoreAssistantMessage = (content: string) => {
    const offset = coreReplyShownOffsetRef.current
    const continues = offset > 0 && content.length >= offset && content.startsWith(coreReplyShownPrefixRef.current)
    const visibleContent = projectAssistantStreamText(continues ? content.slice(offset) : content)
    setMsgs((current) => {
      const activeIndex = coreMessageRef.current
      if (typeof activeIndex === 'number' && current[activeIndex]?.role === 'assistant') {
        return current.map((message, index) => index === activeIndex ? { ...message, content: visibleContent } : message)
      }
      coreMessageRef.current = current.length
      return [...current, { role: 'assistant', content: visibleContent, mode: coreLastPromptRef.current?.mode }]
    })
  }

  useEffect(() => {
    if (!previewRecovering || !corePreviewUrl || corePreviewUrl === previewUrlAtRecoveryRef.current) return
    if (previewRecoveryTimeoutRef.current) clearTimeout(previewRecoveryTimeoutRef.current)
    previewRecoveryTimeoutRef.current = null
    previewRecoveryInFlightRef.current = false
    setPreviewRecovering(false)
    setPreviewRecoveryError('')
  }, [corePreviewUrl, previewRecovering])

  const setPreviewOverlayError = useCallback((reason: string, message: string) => {
    // Never cover the preview while the app is still being built; the check after the build reports real failures.
    if (coreBuildActiveRef.current) return
    if (!previewOverlayReasonsRef.current.has(reason)) {
      previewOverlayReasonsRef.current.add(reason)
      console.warn(`[preview-overlay] reason=${reason}`)
    }
    setCorePreviewError(message)
    setCoreConnectionError(message)
  }, [])

  useEffect(() => {
    if (!corePreviewUrl) return
    let expectedOrigin: string
    try { expectedOrigin = new URL(corePreviewUrl).origin } catch { return }
    const handlePreviewMessage = (event: MessageEvent) => {
      if (event.source !== corePreviewFrameRef.current?.contentWindow || event.origin !== expectedOrigin) return
      if (!event.data || typeof event.data !== 'object') return
      const data = event.data as { type?: string; requestId?: string; success?: boolean; dataUrl?: string; error?: string; level?: string; args?: unknown[]; timestamp?: string; component?: { id?: string; name?: string }; payload?: { message?: string; reason?: string; file?: string } }
      if (data.type === 'seltra-element-at-result') {
        const pending = elementAtRequestRef.current
        if (pending && pending.id === data.requestId) { elementAtRequestRef.current = null; pending.resolve((data as { component?: { id: string; name: string; tag?: string; text?: string } | null }).component ?? null) }
        return
      }
      if (data.type === 'seltra-text-edited') {
        const edit = data as unknown as { component?: { id?: string; name?: string; tag?: string }; before?: string; after?: string }
        if (!edit.component?.id || typeof edit.before !== 'string' || typeof edit.after !== 'string') return
        const parts = edit.component.id.split(':'); const col = Number(parts.pop()); const line = Number(parts.pop())
        const component = { id: edit.component.id, name: edit.component.name ?? 'text', relativePath: parts.join(':').replace(/\\/g, '/'), lineNumber: line, columnNumber: col, tag: edit.component.tag, text: edit.before }
        // Edits are batched like Lovable's: the preview already shows the new text, and nothing is sent until Send.
        setTextChanges((current) => {
          const existing = current.find((item) => item.component.id === component.id)
          const original = existing?.before ?? edit.before!
          const rest = current.filter((item) => item.component.id !== component.id)
          return original === edit.after ? rest : [...rest, { component: { ...component, text: original }, before: original, after: edit.after! }]
        })
        return
      }
      if (data.type === 'dyad-component-selector-initialized') {
        corePreviewFrameRef.current?.contentWindow?.postMessage({ type: 'dyad-pro-mode', enabled: true }, expectedOrigin)
        return
      }
      if (data.type === 'dyad-component-selected' && data.component && typeof data.component.id === 'string' && typeof data.component.name === 'string') {
        setCoreElementPickerActive(false)
        const location = data.component.id.split(':')
        const columnNumber = Number(location.pop())
        const lineNumber = Number(location.pop())
        const relativePath = location.join(':')
        if (!relativePath || !Number.isFinite(lineNumber) || !Number.isFinite(columnNumber)) return
        const picked = [{ id: data.component.id, name: data.component.name, relativePath: relativePath.replace(/\\/g, '/'), lineNumber, columnNumber, tag: (data.component as { tag?: string }).tag, text: (data.component as { text?: string }).text }]
        coreSelectedRef.current = picked
        setCoreSelectedComponents(picked)
        window.setTimeout(() => document.querySelector<HTMLTextAreaElement>('textarea')?.focus(), 50)
        return
      }
      if ((data.type === 'pushState' || data.type === 'replaceState' || data.type === 'dyad-document-loaded') && data.payload && typeof (data.payload as { newUrl?: string }).newUrl === 'string') {
        try {
          const next = new URL((data.payload as { newUrl: string }).newUrl)
          if (next.origin === expectedOrigin) {
            const path = next.pathname || '/'
            setPreviewRoute(path)
            setPreviewRoutes((current) => current.includes(path) ? current : [...current, path])
          }
        } catch { /* ignore malformed urls */ }
        return
      }
      if (data.type === 'seltra:preview-auth-expired') {
        setPreviewRecoveryError('Preview access expired. Reconnecting to your app…')
        void recoverCorePreview()
        return
      }
      if (data.type === 'dyad-screenshot-response' && data.requestId === corePreviewScreenshotRequestRef.current) {
        corePreviewScreenshotRequestRef.current = undefined
        if (data.success && typeof data.dataUrl === 'string' && data.dataUrl.startsWith('data:image/')) {
          const pending = annotateCaptureRef.current
          annotateCaptureRef.current = null
          if (pending) annotationAttachRef.current(data.dataUrl, pending)
        } else { annotateCaptureRef.current = null; toast.error('Seltra could not capture the preview. Try again in a moment.') }
        return
      }
      if (data.type === 'console-log') {
        const level = ['log', 'info', 'debug', 'warn', 'error'].includes(data.level ?? '') ? data.level! : 'log'
        const message = Array.isArray(data.args) ? data.args.map((item) => typeof item === 'string' ? item : JSON.stringify(item)).join(' ') : ''
        setCorePreviewConsole((current) => [...current, { level, message: message.slice(0, 2000), timestamp: data.timestamp || new Date().toISOString() }].slice(-100))
        return
      }
      if (['window-error', 'unhandled-rejection', 'iframe-sourcemapped-error'].includes(data.type ?? '')) {
        const message = data.payload?.message || data.payload?.reason || `Preview reported ${data.type}${data.payload?.file ? ` in ${data.payload.file}` : ''}.`
        const overlayTransition = previewOverlayTransition({ type: data.type ?? '', message })
        if (overlayTransition?.action === 'set') setPreviewOverlayError(overlayTransition.reason, 'The app preview could not be reached.')
        setCorePreviewConsole((current) => [...current, { level: 'error', message: message.slice(0, 2000), timestamp: new Date().toISOString() }].slice(-100))
      }
    }
    window.addEventListener('message', handlePreviewMessage)
    return () => window.removeEventListener('message', handlePreviewMessage)
  }, [corePreviewUrl, recoverCorePreview, setPreviewOverlayError])

  const navigatePreviewRoute = (path: string) => {
    setRouteMenuOpen(false)
    if (!corePreviewUrl) return
    try {
      const origin = new URL(corePreviewUrl).origin
      corePreviewFrameRef.current?.contentWindow?.postMessage({ type: 'navigate', payload: { url: `${origin}${path}` } }, origin)
      setPreviewRoute(path)
    } catch { /* preview url not ready */ }
  }

  const captureCorePreview = () => {
    const frame = corePreviewFrameRef.current
    if (!frame?.contentWindow || !corePreviewUrl) return
    const requestId = crypto.randomUUID()
    corePreviewScreenshotRequestRef.current = requestId
    frame.contentWindow.postMessage({ type: 'dyad-take-screenshot', requestId }, new URL(corePreviewUrl).origin)
    window.setTimeout(() => {
      if (corePreviewScreenshotRequestRef.current === requestId) {
        corePreviewScreenshotRequestRef.current = undefined
        console.warn('[dashboard] Core preview snapshot request timed out.')
      }
    }, 10_000)
  }

  const toggleCoreElementPicker = () => {
    if (!corePreviewFrameRef.current?.contentWindow || !corePreviewUrl) return
    const type = coreElementPickerActive ? 'deactivate-dyad-component-selector' : 'activate-dyad-component-selector'
    corePreviewFrameRef.current.contentWindow.postMessage({ type }, new URL(corePreviewUrl).origin)
    setCoreElementPickerActive((active) => !active)
  }

  const [textChanges, setTextChanges] = useState<Array<{ component: (typeof coreSelectedComponents)[number]; before: string; after: string }>>([])
  const sendTextChanges = () => {
    if (!activeStore || sending) { toast.error('Wait for the current run to finish, then send your text changes.'); return }
    if (textChanges.length === 0) return
    const components = textChanges.map((item) => item.component)
    coreSelectedRef.current = components
    setCoreSelectedComponents(components)
    const list = textChanges.map((item) => `- In the selected ${item.component.name ?? 'text'}: change "${item.before}" to "${item.after}"`).join('\n')
    setTextChanges([])
    setPreviewTool(null)
    postToPreview({ type: 'seltra-text-edit-deactivate' })
    void runCorePrompt(`Apply these text changes. Change only the wording, keep the layout, styling and everything else exactly as it is.\n${list}`, 'build', activeStore, [], false, false)
  }
  const clearTextChanges = () => {
    setTextChanges([])
    // The preview holds the edited text; reload it so the original wording comes back.
    const frame = corePreviewFrameRef.current
    if (frame) { try { frame.src = frame.src } catch { /* ignore */ } }
    setPreviewTool(null)
  }
  const postToPreview = (message: Record<string, unknown>) => {
    if (!corePreviewFrameRef.current?.contentWindow || !corePreviewUrl) return
    try { corePreviewFrameRef.current.contentWindow.postMessage(message, new URL(corePreviewUrl).origin) } catch { /* preview not ready */ }
  }
  const stopPreviewTools = () => {
    if (coreElementPickerActive) { postToPreview({ type: 'deactivate-dyad-component-selector' }); setCoreElementPickerActive(false) }
    if (previewTool === 'text') postToPreview({ type: 'seltra-text-edit-deactivate' })
    setPreviewTool(null)
    setCommentDraft(null)
    setAnnotStrokes([])
    setAnnotRedo([])
  }
  const selectPreviewTool = (tool: 'select' | 'text' | 'comment' | 'annotate') => {
    const wasActive = tool === 'select' ? coreElementPickerActive : tool === previewTool
    stopPreviewTools()
    if (wasActive) return
    if (tool === 'select') { postToPreview({ type: 'activate-dyad-component-selector' }); setCoreElementPickerActive(true) }
    else if (tool === 'text') { postToPreview({ type: 'seltra-text-edit-activate' }); setPreviewTool('text') }
    else if (tool === 'comment') setPreviewTool('comment')
    else setPreviewTool('annotate')
  }
  const lookupElementAt = (x: number, y: number) => new Promise<{ id: string; name: string; tag?: string; text?: string } | null>((resolve) => {
    const id = crypto.randomUUID()
    elementAtRequestRef.current = { id, resolve }
    postToPreview({ type: 'seltra-element-at', requestId: id, x, y })
    window.setTimeout(() => { if (elementAtRequestRef.current?.id === id) { elementAtRequestRef.current = null; resolve(null) } }, 1500)
  })
  const placeComment = async (event: React.MouseEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    const px = (event.clientX - rect.left) / rect.width
    const py = (event.clientY - rect.top) / rect.height
    setCommentDraft({ px, py, note: '', send: true })
    const found = await lookupElementAt(event.clientX - rect.left, event.clientY - rect.top)
    if (found) setCommentDraft((draft) => draft ? { ...draft, name: found.name, id: found.id, tag: found.tag, text: found.text } : draft)
  }
  const sendComment = () => {
    if (!commentDraft || !commentDraft.note.trim() || !activeStore) return
    if (commentDraft.send && sending) { toast.error('Wait for the current run to finish, then send your comment.'); return }
    const draft = commentDraft
    if (draft.id && draft.send) {
      const parts = draft.id.split(':'); const col = Number(parts.pop()); const line = Number(parts.pop())
      const picked = [{ id: draft.id, name: draft.name ?? 'element', relativePath: parts.join(':').replace(/\\/g, '/'), lineNumber: line, columnNumber: col, tag: draft.tag, text: draft.text }]
      coreSelectedRef.current = picked
      setCoreSelectedComponents(picked)
    }
    setPreviewComments((current) => [...current, { id: crypto.randomUUID(), px: draft.px, py: draft.py, text: draft.note.trim(), name: draft.name, sent: draft.send }])
    setCommentDraft(null)
    if (!draft.send) return
    const where = draft.name ? `on the ${draft.tag ?? 'element'} "${draft.name}"${draft.text ? ` that reads "${draft.text.slice(0, 80)}"` : ''}` : `about ${Math.round(draft.px * 100)}% across and ${Math.round(draft.py * 100)}% down the page`
    void runCorePrompt(`The merchant left a comment on the live preview ${where}: "${draft.note.trim()}". Make the change they are asking for and leave everything else as it is.`, 'build', activeStore, [], false, false)
  }

  const commitAnnotation = (stroke: AnnotationStroke) => { setAnnotStrokes((current) => [...current, stroke]); setAnnotRedo([]) }
  const undoAnnotation = () => setAnnotStrokes((current) => { if (!current.length) return current; setAnnotRedo((redo) => [...redo, current[current.length - 1]]); return current.slice(0, -1) })
  const redoAnnotation = () => setAnnotRedo((redo) => { if (!redo.length) return redo; setAnnotStrokes((current) => [...current, redo[redo.length - 1]]); return redo.slice(0, -1) })
  const finishAnnotation = () => {
    if (!annotStrokes.length) return
    annotateCaptureRef.current = annotStrokes
    captureCorePreview()
    window.setTimeout(() => { if (annotateCaptureRef.current) { annotateCaptureRef.current = null; toast.error('Seltra could not capture the preview. Try again in a moment.') } }, 11_000)
  }
  annotationAttachRef.current = (dataUrl, strokes) => {
    const image = new window.Image()
    image.onload = () => {
      const canvas = document.createElement('canvas')
      canvas.width = image.naturalWidth; canvas.height = image.naturalHeight
      const context = canvas.getContext('2d')
      if (!context) return
      context.drawImage(image, 0, 0)
      drawStrokes(context, strokes, canvas.width, canvas.height)
      canvas.toBlob((blob) => {
        if (!blob) return
        setCoreFiles((current) => mergePromptFiles(current, [new File([blob], `annotated-preview-${Date.now()}.png`, { type: 'image/png' })]))
        stopPreviewTools()
        window.setTimeout(() => document.querySelector<HTMLTextAreaElement>('textarea')?.focus(), 50)
        toast.success('Your drawing is attached. Say what to change and send.')
      }, 'image/png')
    }
    image.src = dataUrl
  }

  // Settings → Domain asks to publish an unpublished store: open the project and the same publish panel as the preview pane.
  const requestPublishRef = useRef<() => void>(() => undefined)
  const requestPublishRef2 = useRef<(target?: StoreData) => void>(() => undefined)
  requestPublishRef2.current = (target) => { const store = target ?? activeStore; if (!store) return; openStoreProject(store); window.setTimeout(() => setPublishPanelOpen(true), 400) }
  requestPublishRef.current = () => requestPublishRef2.current()
  useEffect(() => {
    const handler = (event: Event) => requestPublishRef2.current((event as CustomEvent<{ store?: StoreData }>).detail?.store)
    window.addEventListener('seltra:request-publish', handler)
    return () => window.removeEventListener('seltra:request-publish', handler)
  }, [])
  const publishedProjectUrl = activeStore?.dashboardApp?.publishedUrl
  const projectIsPublished = Boolean(publishedProjectUrl || ['published', 'deployed'].includes(activeStore?.dashboardApp?.status?.toLowerCase() ?? ''))
  const getPublishCoreSession = useCallback(async (): Promise<CoreSession> => {
    if (!activeStore?.id) throw new Error('Select an app before publishing.')
    // The Publish panel asks for a session on every status poll (two per 2 s). Minting a new one each time sent a
    // Backend session request every second while the panel was open; the shared cache reuses one until it expires.
    return getCoreSession(activeStore.id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeStore?.id])

  // Visits to the published site for the publish panel's eye icon (Backend reads Cloudflare Analytics Engine).
  const getSiteVisits = useCallback(async (): Promise<{ configured: boolean; unavailable?: boolean; total: number } | null> => {
    if (!activeStore?.id) return null
    const result = await apiFetch<{ configured: boolean; unavailable?: boolean; total: number }>(`/api/v5/seltra/store/${encodeURIComponent(activeStore.id)}/visits?days=7`)
    return result.data
  }, [activeStore?.id])

  // Subdomain rename for the publish panel: the Backend validates and de-duplicates the slug; the list is updated in place.
  // Keeps every dashboard copy of the store in step with its new address: the list AND the active store the Publish
  // panel reads (a separate copy), otherwise the saved address snaps back to the old name until the next reload.
  const applyRenamedSubdomain = useCallback((saved: string) => {
    if (!activeStore?.id) return
    const storeUrl = `${saved}.seltra.co`
    setStores((current) => current.map((store) => store.id !== activeStore.id ? store : { ...store, slug: saved, storeUrl }))
    storeContext.setActiveStore({ ...activeStore, slug: saved, storeUrl })
  }, [activeStore, storeContext.setActiveStore])
  const renameStoreSubdomain = useCallback(async (nextSlug: string): Promise<string> => {
    if (!activeStore?.id) throw new Error('Select an app first.')
    const result = await apiFetch<{ slug?: string }>(`/api/v5/seltra/store/${encodeURIComponent(activeStore.id)}`, { method: 'PATCH', body: JSON.stringify({ slug: nextSlug }) })
    if (!result.data) throw new Error(result.error || 'That address is not available.')
    const saved = typeof result.data.slug === 'string' && result.data.slug ? result.data.slug : nextSlug
    applyRenamedSubdomain(saved)
    return saved
  }, [activeStore?.id, applyRenamedSubdomain])

  const [user, setUser] = useState<{ id?: string; email: string; name: string; joinedAt?: string; plan?: 'free' | 'premium'; preferences?: Record<string, unknown> } | null>(null)
  const { setTheme: setDashboardTheme } = useTheme()
  const [activeSessions, setActiveSessions] = useState<SessionInfo[]>([])
  const [activeSessionsLoading, setActiveSessionsLoading] = useState(false)
  useEffect(() => {
    if (!user?.id) {
      setActiveSessions([])
      setActiveSessionsLoading(false)
      return
    }
    let active = true
    setActiveSessionsLoading(true)
    void apiFetch<{ sessions: SessionInfo[] }>('/api/v5/auth/sessions').then(({ data, error }) => {
      if (!active) return
      if (error) toast.error(`Could not load active sessions: ${error}`)
      setActiveSessions(data?.sessions ?? [])
      setActiveSessionsLoading(false)
    })
    return () => { active = false }
  }, [user?.id])
  useEffect(() => {
    const saved = sanitizeAppearancePreferences(user?.preferences?.appearance)
    const appearance = { ...DEFAULT_APPEARANCE, ...saved }
    const root = document.documentElement
    root.dataset.seltraChatSize = appearance.textSize
    root.dataset.seltraChatWidth = appearance.width
    root.dataset.seltraMotion = appearance.motion === 'Reduced' ? 'reduced' : 'system'
    root.dataset.seltraChatFont = appearance.font
    setDashboardLanguage(appearance.language)
    root.style.zoom = `${appearance.zoom}%`
    root.style.removeProperty('--seltra-ui-font')
    root.style.setProperty('--seltra-chat-font', chatFontFamily(appearance.font))
    setDashboardTheme(appearance.theme)
  }, [user?.id, user?.preferences, setDashboardTheme])
  const corePreviewDisplayUrl = useMemo(() => {
    if (!corePreviewUrl) return ''
    try {
      const url = new URL(corePreviewUrl)
      url.searchParams.set('__seltra_plan', user?.plan === 'premium' ? 'premium' : 'free')
      return url.toString()
    } catch {
      return corePreviewUrl
    }
  }, [corePreviewUrl, user?.plan])
  // The preview URL the frame uses carries a reusable token, so it is never exposed as a link. A click opens the tab
  // at once (popup blockers allow it) and points it at a single-use link minted by Core for this preview only.
  const openPreviewInNewTab = async () => {
    const storeId = activeStore?.id
    if (!corePreviewDisplayUrl || !storeId) return
    const tab = window.open('about:blank', '_blank')
    try {
      const coreUrl = process.env.NEXT_PUBLIC_CORE_URL?.replace(/\/$/, '')
      if (!coreUrl) throw new Error('The Seltra builder is not configured.')
      const session = await getCoreSession(storeId)
      const target = new URL(corePreviewDisplayUrl)
      target.searchParams.delete('preview_token')
      const response = await fetch(`${coreUrl}/api/preview/open-link`, {
        method: 'POST',
        headers: { authorization: `Bearer ${session.coreToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ url: target.toString() }),
      })
      const body = await response.json().catch(() => ({})) as { url?: string }
      if (!response.ok || !body.url) throw new Error('Could not open the preview.')
      if (tab) { tab.opener = null; tab.location.href = body.url } else window.open(body.url, '_blank', 'noopener')
    } catch {
      tab?.close()
      toast.error('Could not open the preview in a new tab. Please try again.')
    }
  }
  const [merchantProfile, setMerchantProfile] = useState<{ businessType?: string; businessName?: string; storeName?: string; whatYouSell?: string; basedIn?: string } | null>(null)
  const [msgs, setMsgs] = useState<Msg[]>([])
  const [hasNewActivity, setHasNewActivity] = useState(false)
  const [input, setInput] = useState('')
  const [builderMode, setBuilderMode] = useState<'build' | 'plan' | 'chat'>('build')
  // Plan direction cards talk to the gateway through the current Core client; one stable function for their effects.
  const planBriefCall = useMemo(() => async <T,>(route: 'get' | 'patch' | 'choose-direction' | 'directions' | 'approve', body: Record<string, unknown>, timeoutMs?: number): Promise<T> => {
    // A reopened conversation has not connected to Core yet (that happens on the first prompt): connect now and wait briefly.
    if (!coreClientRef.current) { quietConnectRef.current = true; setCoreWorkspaceOpened(true) }
    for (let waited = 0; !coreClientRef.current && waited < 15_000; waited += 250) await new Promise((resolve) => setTimeout(resolve, 250))
    const client = coreClientRef.current
    if (!client) throw Object.assign(new Error('The builder is still connecting. Try again in a moment.'), { code: 'CORE_NOT_READY' })
    return client.brief<T>(route, body, timeoutMs)
  }, [])
  const approveBlueprintRef = useRef(approveCoreBlueprint)
  approveBlueprintRef.current = approveCoreBlueprint
  useEffect(() => {
    if (!coreBlueprint || builderMode !== 'build' || autoApproveAttemptedRef.current.has(coreBlueprint.chatId)) return
    const approvalKey = `seltra:core:blueprint-approved:${activeStore?.id ?? ''}`
    if (localStorage.getItem(approvalKey) === '1') return
    autoApproveAttemptedRef.current.add(coreBlueprint.chatId)
    // Approval can fail while the sandbox is still waking or the runtime connection is being re-established.
    // Build mode has no approve button, so retry on our own (2.5s, 5s, 7.5s) and only surface an error after the last try.
    const attempt = (n: number) => {
      const last = n >= 3
      void approveBlueprintRef.current(last ? undefined : { quiet: true }).catch(() => {
        if (!last) window.setTimeout(() => attempt(n + 1), 2500 * (n + 1))
      })
    }
    attempt(0)
  }, [coreBlueprint, builderMode, activeStore?.id])
  const [sending, setSending] = useState(false)
  // Set the moment send is tapped, while the limit and credit checks are still on the network.
  const [sendPending, setSendPending] = useState(false)
  // The builder's event stream dropped after having been connected (shown as a banner on phones).
  const [streamDown, setStreamDown] = useState(false)
  const streamHadConnectedRef = useRef(false)
  const streamFailuresRef = useRef(0)
  const [queuedToSend, setQueuedToSend] = useState<string | null>(null)
  useEffect(() => {
    const viewport = window.visualViewport
    if (!viewport) return
    const update = () => {
      const covered = window.innerWidth < 1024 ? Math.max(0, Math.round(window.innerHeight - viewport.height - viewport.offsetTop)) : 0
      document.documentElement.style.setProperty('--seltra-keyboard', `${covered > 80 ? covered : 0}px`)
    }
    viewport.addEventListener('resize', update)
    viewport.addEventListener('scroll', update)
    return () => { viewport.removeEventListener('resize', update); viewport.removeEventListener('scroll', update) }
  }, [])
  const sendingRef = useRef(false)
  sendingRef.current = sending
  const [nowTick, setNowTick] = useState(() => Date.now())
  useEffect(() => {
    if (!sending) return
    const timer = window.setInterval(() => setNowTick(Date.now()), 1_000)
    return () => window.clearInterval(timer)
  }, [sending])
  const [coreNoResponse, setCoreNoResponse] = useState(false)
  const [coreWatchdog, setCoreWatchdog] = useState<{
    armedAt: number
    lastFrameAt: number
    firedAt: number
    elapsedMs: number
    pendingUserInput: boolean
    status: 'stalled' | 'failed'
    traceId: string
    reason?: string
  } | null>(null)
  const [coreStartupStatus, setCoreStartupStatus] = useState('')
  const pendingUserInputVisible = Boolean(coreQuestionnaire || corePendingInputs.length)
  useEffect(() => {
    if (pendingUserInputVisible) {
      coreWatchdogSuspendedAtRef.current ??= Date.now()
      setCoreWatchdog((current) => current?.status === 'failed' ? current : null)
      return
    }

    if (coreWatchdogSuspendedAtRef.current !== undefined) {
      const suspendedForMs = Date.now() - coreWatchdogSuspendedAtRef.current
      if (coreWatchdogArmedAtRef.current !== undefined) {
        coreWatchdogArmedAtRef.current += suspendedForMs
        coreLastFrameAtRef.current = Date.now()
      }
      coreWatchdogSuspendedAtRef.current = undefined
    }
    if (!shouldArmCoreWatchdog({ sending, workflowRunId, acceptedRunId: coreWatchdogAcceptedRunId }) || coreFrameError) return

    const run = coreRunRef.current
    if (!run) return
    if (coreWatchdogRunIdRef.current !== workflowRunId) {
      const startedAt = Date.now()
      coreWatchdogRunIdRef.current = workflowRunId
      coreWatchdogArmedAtRef.current = startedAt
      coreLastFrameAtRef.current = startedAt
      coreWatchdogFiringRef.current = false
      setCoreWatchdog(null)
    }

    let cancelled = false
    let timer: number | undefined
    const schedule = (delayMs: number) => {
      if (timer !== undefined) window.clearTimeout(timer)
      timer = window.setTimeout(() => void check(), Math.max(0, delayMs))
    }
    const probeCore = async () => {
      const client = coreClientRef.current
      const runtime = coreRuntimeRef.current
      const chatId = coreChatRef.current
      if (!client || !runtime || chatId === undefined) {
        return { active: null as boolean | null, completion: undefined as { outcome?: string; intentId?: string; error?: string } | undefined }
      }
      const actor = await client.invoke<{
        actorInstanceId: string
        revision: number
        stopPolicyVersion?: number
        encodedState?: {
          active?: unknown
          lastCompletion?: { intentId?: string; outcome?: string; error?: string }
        }
      }>(
        'distributed-machine:subscribe',
        [{ protocolVersion: 1, machineId: 'chat_stream', encodedKey: { chatId } }],
        runtime,
      )
      const state = actor.encodedState
      if (!state || !Object.prototype.hasOwnProperty.call(state, 'active')) {
        throw new Error('Core chat-stream status omitted its active state.')
      }
      return {
        active: state.active !== null,
        completion: state.lastCompletion,
        actor,
      }
    }
    const abortCoreRun = async () => {
      const client = coreClientRef.current
      const runtime = coreRuntimeRef.current
      const chatId = coreChatRef.current
      if (!client || !runtime || chatId === undefined) {
        throw new Error('Core is unavailable for cancellation.')
      }
      const machine = { protocolVersion: 1, machineId: 'chat_stream', encodedKey: { chatId } }
      const actor = await client.invoke<{
        actorInstanceId: string
        revision: number
        stopPolicyVersion?: number
        encodedState?: { active?: unknown }
      }>('distributed-machine:subscribe', [machine], runtime)
      if (!actor.encodedState || !Object.prototype.hasOwnProperty.call(actor.encodedState, 'active')) {
        throw new Error('Core cancellation snapshot omitted its active state.')
      }
      if (actor.encodedState.active === null) return
      const receipt = await client.invoke<{ kind: string; reason?: string }>(
        'distributed-machine:dispatch',
        [{
          ...machine,
          expectedActorInstanceId: actor.actorInstanceId,
          expectedRevision: actor.revision,
          messageId: crypto.randomUUID(),
          encodedEvent: {
            type: 'cancel-active',
            stopId: crypto.randomUUID(),
            observedStopPolicyVersion: actor.stopPolicyVersion ?? 0,
          },
        }],
        runtime,
      )
      if (receipt.kind !== 'applied' && receipt.kind !== 'replayed') {
        throw new Error(receipt.reason || 'Core did not accept the cancellation request.')
      }
    }
    const check = async () => {
      if (cancelled || coreRunRef.current?.id !== run.id) return
      const armedAt = coreWatchdogArmedAtRef.current ?? Date.now()
      const lastFrameAt = coreLastFrameAtRef.current ?? armedAt
      const checkAt = Date.now()
      const elapsedMs = Math.max(0, checkAt - armedAt)
      const idleMs = Math.max(0, checkAt - lastFrameAt)
      const remainingHardCapMs = CORE_NO_RESPONSE_HARD_CAP_MS - idleMs
      if (remainingHardCapMs > 0 && idleMs < CORE_NO_RESPONSE_IDLE_MS) {
        schedule(Math.min(CORE_NO_RESPONSE_IDLE_MS - idleMs, remainingHardCapMs))
        return
      }

      const firedAt = Date.now()
      let coreActive: boolean | null = null
      let completion: { outcome?: string; intentId?: string; error?: string } | undefined
      try {
        const status = await probeCore()
        coreActive = status.active
        completion = status.completion
      } catch (error) {
        console.warn('[agent-stream] Core status probe failed', {
          traceId: coreClientRef.current?.traceId ?? 'unavailable',
          error: error instanceof Error ? error.message : String(error),
        })
      }
      if (cancelled || coreRunRef.current?.id !== run.id) return

      const matchingCompletion =
        completion?.intentId === coreIntentRef.current ? completion : undefined
      const isTerminalCompletion =
        matchingCompletion?.outcome === 'completed' ||
        matchingCompletion?.outcome === 'cancelled'
      const decision = getCoreWatchdogDecision({
        now: Date.now(),
        armedAt,
        lastFrameAt: coreLastFrameAtRef.current ?? lastFrameAt,
        pendingUserInput: pendingUserInputVisible,
        coreActive,
        coreCompleted: isTerminalCompletion,
        hardCapMs: CORE_NO_RESPONSE_HARD_CAP_MS,
      })
      if (decision === 'completed') {
        setCoreWatchdog(null)
        setSending(false)
        setCoreStartupStatus('')
        return
      }
      if (decision === 'failed') {
        if (coreWatchdogFiringRef.current) return
        coreWatchdogFiringRef.current = true
        const failedAt = Date.now()
        const failedLastFrameAt = coreLastFrameAtRef.current ?? lastFrameAt
        const elapsedMs = Math.max(0, failedAt - failedLastFrameAt)
        const traceId = coreClientRef.current?.traceId ?? 'unavailable'
        const endedWithCoreError = matchingCompletion?.outcome === 'errored'
        const reason = endedWithCoreError
          ? matchingCompletion?.error || 'Core reported that the run ended with an error.'
          : `Core stopped responding after ${Math.ceil(elapsedMs / 1_000)} seconds. Trace ID: ${traceId}.`
        try {
          await abortCoreRun()
          if (cancelled || coreRunRef.current?.id !== run.id) return
          await persistRunEventRef.current('run.failed', 'build', 'failed', {
            code: endedWithCoreError ? 'CORE_RUN_ERRORED' : 'CORE_NO_RESPONSE',
            message: reason,
            coreTraceId: traceId,
            armedAt: new Date(armedAt).toISOString(),
            lastFrameAt: new Date(failedLastFrameAt).toISOString(),
            firedAt: new Date(failedAt).toISOString(),
            elapsedMs,
            pendingUserInput: pendingUserInputVisible,
          }, true)
          setCoreWatchdog({
            armedAt,
            lastFrameAt: failedLastFrameAt,
            firedAt: failedAt,
            elapsedMs,
            pendingUserInput: pendingUserInputVisible,
            status: 'failed',
            traceId,
            reason,
          })
          setCoreNoResponse(true)
          setSending(false)
          setCoreStartupStatus('')
          setAgentStreamPhase('error')
          setResumeProjectAvailable(true)
          setCoreTodoOutcomeState({ runId: run.id, chatId: coreChatRef.current ?? -1, outcome: 'failed' })
          if (coreRunHeartbeatRef.current) {
            window.clearInterval(coreRunHeartbeatRef.current)
            coreRunHeartbeatRef.current = undefined
          }
          coreRunRef.current = undefined
          dispatchWorkbench({ type: 'failed', friendlyMessage: reason })
          captureWorkbenchEvent({ type: 'failed', friendlyMessage: reason })
        } catch (error) {
          coreWatchdogFiringRef.current = false
          console.warn('[agent-stream] Could not safely terminate the stalled Core run', {
            runId: run.id,
            traceId,
            error,
          })
          setCoreWatchdog({
            armedAt,
            lastFrameAt: failedLastFrameAt,
            firedAt,
            elapsedMs,
            pendingUserInput: pendingUserInputVisible,
            status: 'stalled',
            traceId,
          })
          schedule(5_000)
        }
        return
      }

      if (decision === 'stalled') {
        const stalledAt = Date.now()
        setCoreWatchdog({
          armedAt,
          lastFrameAt: coreLastFrameAtRef.current ?? lastFrameAt,
          firedAt: stalledAt,
          elapsedMs: Math.max(0, stalledAt - armedAt),
          pendingUserInput: pendingUserInputVisible,
          status: 'stalled',
          traceId: coreClientRef.current?.traceId ?? 'unavailable',
        })
      }
      schedule(
        Math.min(
          CORE_NO_RESPONSE_IDLE_MS,
          Math.max(1, CORE_NO_RESPONSE_HARD_CAP_MS - (Date.now() - (coreLastFrameAtRef.current ?? lastFrameAt))),
        ),
      )
    }
    void check()
    return () => {
      cancelled = true
      if (timer !== undefined) window.clearTimeout(timer)
    }
  }, [sending, workflowRunId, coreWatchdogAcceptedRunId, coreFrameError, pendingUserInputVisible])
  const [figmaDialogOpen, setFigmaDialogOpen] = useState(false)
  const [figmaUrl, setFigmaUrl] = useState('')
  const [figmaImporting, setFigmaImporting] = useState(false)
  // null = not known yet (or Figma sign-in is not set up here): Import is tried directly.
  const [figmaConnected, setFigmaConnected] = useState<boolean | null>(null)
  const [figmaWaiting, setFigmaWaiting] = useState(false)
  // The imported design waits here as a card until the merchant sends; its data is attached out of sight.
  const [figmaImport, setFigmaImport] = useState<FigmaImportItem | null>(null)
  const figmaWaitRef = useRef<AbortController | null>(null)
  const figmaAvailableRef = useRef<boolean | null>(null)
  useEffect(() => {
    if (!figmaDialogOpen || !FIGMA_IMPORT_ENABLED) return
    let cancelled = false
    void apiFetch<FigmaStatus>(FIGMA_STATUS_PATH).then(({ data }) => {
      if (cancelled || !data) return
      figmaAvailableRef.current = data.available
      if (data.available) setFigmaConnected(data.connected)
    })
    return () => { cancelled = true }
  }, [figmaDialogOpen])
  const [activityTick, setActivityTick] = useState(0)
  const [buildId, setBuildId] = useState<string | null>(null)
  const [buildLaunchStarted, setBuildLaunchStarted] = useState(false)
  const activityPhase: 'idle' | ActivityPhase = buildId
    ? 'building'
    : !sending
      ? 'idle'
      : msgs[msgs.length - 1]?.role === 'user'
        ? 'waiting'
        : 'streaming'
  const activityStage = activityPhase === 'idle' ? null : deriveActivityStage(activityPhase, activityTick, buildLaunchStarted)
  // `?section=orders` (from emails and notifications) opens that tab directly.
  const [tab, setTab] = useState(() => {
    if (typeof window === 'undefined') return 'home'
    const section = new URLSearchParams(window.location.search).get('section')
    return section && NAV_TABS.some((item) => item.id === section) ? section : 'home'
  })
  // Back from hosted checkout (Pro or a domain): the Backend confirms with the payment provider before anything is granted.
  useCheckoutReturn(apiFetch, {
    onPlanChanged: () => { void fetchSeltraAuthMe<{ user?: { plan?: string } }>().then((r) => { const next = r.data.user?.plan === 'premium' ? 'premium' : 'free'; setUser((u) => (u ? { ...u, plan: next } : u)) }) },
    onOpenDomains: () => setTab('domains'),
  })
  const [rev, setRev] = useState(0)
  const [convId, setConvId] = useState<string | undefined>()
  coreDashboardConversationRef.current = convId
  const [conversations, setConversations] = useState<Conversation[]>([])
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [previewOpen, setPreviewOpen] = useState(false)
  // Opening a saved project shows the workbench skeleton while the thread is restored behind the scenes.
  const [workbenchRestoring, setWorkbenchRestoring] = useState(false)
  useEffect(() => {
    if (!previewOpen || corePreviewUrl || corePreviewError || previewTipPaused || previewTipsDismissed) return
    const timer = window.setInterval(() => setPreviewTipIndex((current) => (current + 1) % PREVIEW_TIPS.length), 5000)
    return () => window.clearInterval(timer)
  }, [previewOpen, corePreviewUrl, corePreviewError, previewTipPaused, previewTipsDismissed])
  const [previewDevice, setPreviewDevice] = useState<'desktop' | 'tablet' | 'mobile'>('desktop')
  const [chatMenuOpen, setChatMenuOpen] = useState(false)
  const [buildProgress, setBuildProgress] = useState<BuildProgress | null>(null)
  const [resumeProjectAvailable, setResumeProjectAvailable] = useState(false)
  const [connection, setConnection] = useState<LinkState>('online')
  const [pillDismissed, setPillDismissed] = useState(false)
  const connectionRef = useRef<LinkState>('online')
  const browserOffline = useRef(false)
  const reconnectSource = useRef<'browser' | 'stream'>('browser')
  const setLink = useCallback((next: LinkState) => {
    if (connectionRef.current !== next) setPillDismissed(false)
    connectionRef.current = next
    setConnection(next)
  }, [])
  const reportConnection = useCallback((next: LinkState) => {
    if (browserOffline.current) {
      setLink('offline')
      return
    }
    reconnectSource.current = 'stream'
    setLink(next)
  }, [setLink])
  const [mobileSidebar, setMobileSidebar] = useState(false)
  const [mobileView, setMobileView] = useState<'chat' | 'store'>('chat')
  // Phone reloads are recorded with what was happening (lib/reload-diagnostic.ts), to find what reloads a build.
  const reloadDiagnosticViewRef = useRef('')
  reloadDiagnosticViewRef.current = `${tab}:${mobileView}`
  useEffect(() => installReloadDiagnostic(() => ({ building: sendingRef.current, view: reloadDiagnosticViewRef.current })), [])
  const [stores, setStores] = useState<StoreData[]>([])
  const [storesLoading, setStoresLoading] = useState(true)
  // Chats live in History. Everything that lists or counts stores uses this, never the raw list.
  const storeList = useMemo(() => stores.filter((store) => !isConversationOnly(store)), [stores])
  const [projectLimitOpen, setProjectLimitOpen] = useState(false)
  const [projectLimitInfo, setProjectLimitInfo] = useState<{ currentStoreCount?: number; maxStores?: number; plan?: 'free' | 'premium' }>({})
  const [announcementVisible, setAnnouncementVisible] = useState(false)
  const [pendingAttachment, setPendingAttachment] = useState<PendingAttachment | null>(null)
  const pendingAttachmentRef = useRef<PendingAttachment | null>(null)
  const [credits, setCredits] = useState<{ used: number; limit: number; balance?: number; held?: number; left?: number; resetsAt: string; period?: 'day' | 'month'; monthlyCap?: number; monthlyRemaining?: number; estimates?: { firstBuild: number; edit: number } } | null>(null)
  const [billingPlansOpen, setBillingPlansOpen] = useState(false)
  const dashboardLanguage = useDashboardLanguage()
  // Set while a send is being checked, so a double press cannot slip a second prompt through.
  const sendGateRef = useRef(false)
  const [buildConversationId, setBuildConversationId] = useState<string | undefined>()

  // ── Business Planner Agent state — an inline chat thread that asks one
  // clarifying question at a time (Claude-style), instead of a blocking modal. ──
  const [plannerQueue, setPlannerQueue] = useState<PlannerQuestion[]>([])
  const [plannerIndex, setPlannerIndex] = useState(0)
  const [plannerPrompt, setPlannerPrompt] = useState('')
  const [plannerAnswers, setPlannerAnswers] = useState<Record<string, string>>({})

  useEffect(() => {
    pendingAttachmentRef.current = pendingAttachment
  }, [pendingAttachment])

  // The dashboard workbench owns the Core runtime connection. Keeping this
  // connection here means prompts, streamed messages, and preview state stay
  // in the existing dashboard conversation instead of navigating to /builder.
  useEffect(() => {
    if (!activeStore?.id || !coreWorkspaceOpened || !getToken()) {
      coreEventsRef.current?.close()
      coreEventsRef.current = null
      coreClientRef.current = null
      coreTenantRef.current = undefined
      coreRuntimeRef.current = undefined
      coreTenantRef.current = undefined
      setCoreConnected(false)
      setCoreGatewayError('')
      return
    }
    const tenantId = activeStore.id
    const existingClient = coreTenantRef.current === tenantId ? coreClientRef.current : null
    coreTenantRef.current = tenantId
    setCoreGatewayError('')
    coreRuntimeRef.current = undefined
    try {
      const saved = JSON.parse(localStorage.getItem(`seltra:core:last-app:${tenantId}`) ?? 'null') as { appId?: number; chatId?: number } | null
      coreAppRef.current = saved?.appId
      coreChatRef.current = saved?.chatId
    } catch {
      coreAppRef.current = undefined
      coreChatRef.current = undefined
    }
    const getSession = () => getCoreSession(tenantId)
    const refreshSession = () => getCoreSession(tenantId, true)
    const client = existingClient ?? new CoreClient(getSession, refreshSession)
    coreClientRef.current = client
    let cancelled = false
    let workspaceRestore: Promise<void> | undefined
    const restoreWorkspaceBeforeConnect = () => {
      if (workspaceRestore) return workspaceRestore
      workspaceRestore = (async () => {
        let appId = coreAppRef.current
        if (!Number.isSafeInteger(appId) || !appId || appId <= 0) {
          const lookup = await apiFetch<Array<{ coreAppId: number }>>(`/api/v5/builder/apps?tenantId=${encodeURIComponent(tenantId)}`)
          if (cancelled) return
          if (lookup.error) throw Object.assign(new Error('Could not look up the saved project.'), { status: lookup.status })
          const existingApp = lookup.data?.find((app) => Number.isSafeInteger(app.coreAppId) && app.coreAppId > 0)
          if (!existingApp) return
          appId = existingApp.coreAppId
          coreAppRef.current = appId
          localStorage.setItem(`seltra:core:last-app:${tenantId}`, JSON.stringify({ appId }))
        }
      })().finally(() => { workspaceRestore = undefined })
      return workspaceRestore
    }
    const attachCoreApp = async (runtimeId: string, appId: number) => {
      const machine = { protocolVersion: 1, machineId: 'app_run', encodedKey: { appId } }
      try {
        const actor = await client.invoke<{ encodedState?: { url?: { appUrl?: string } } }>('distributed-machine:subscribe', [machine], runtimeId)
        const app = await client.invoke<{ name?: string; path?: string }>('get-app', [appId], runtimeId).catch(() => null)
        await client.invoke('select-app-for-preview', [{ appId }], runtimeId)
        const previewUrl = actor.encodedState?.url?.appUrl
        if (previewUrl && coreRuntimeRef.current === runtimeId) {
          // The iframe starts loading now, hidden behind the blurred snapshot (see previewSettled), so the load runs in
          // parallel with everything else instead of waiting for a readiness poll.
          logCorePhase('preview ready')
          // Same URL (a reconnect or a chat turn): the frame is already showing it and fires no new load, so leave it on screen.
          if (corePreviewUrlRef.current !== previewUrl) setCorePreviewLoaded(false)
          setCorePreviewUrl(previewUrl)
          if (!isQuietTurn()) setPreviewOpen(true)
        }
        else await client.invoke('restart-app', [{ appId }], runtimeId)
        if (app?.name && coreRuntimeRef.current === runtimeId) {
          void apiFetch('/api/v5/builder/apps/state', {
            method: 'POST',
            body: JSON.stringify({ tenantId, coreAppId: appId, name: app.name, ...(app.path ? { corePath: app.path } : {}), status: previewUrl ? 'live' : 'draft', ...(previewUrl ? { previewUrl } : {}), eventType: 'app.reconnected' }),
          }).catch((error) => console.warn('[builder] Could not refresh the app record from Core', { tenantId, appId, error }))
        }
      } catch (error) {
        console.warn('[agent-stream] failed to restore preview', {
          projectId: tenantId,
          appId,
          operationId: client.traceId,
          ...getSafeErrorDetails(error),
        })
        // While a build is running it brings its own preview up; a failed reattach then is not a failed run, and
        // recording it as one stopped a healthy build on screen ("The preview didn't start") and blocked the finish.
        if (coreRuntimeRef.current === runtimeId && (sendingRef.current || corePromptInFlightRef.current)) return
        if (coreRuntimeRef.current === runtimeId && coreRunRef.current?.id) {
          void persistRunEventRef.current('preview.failed', 'verify', 'running', { error: 'Preview could not reconnect.' })
          setPreviewOverlayError('PREVIEW_FAILED', 'Seltra could not reconnect to the app preview.')
        } else if (coreRuntimeRef.current === runtimeId) setCoreGatewayError('Seltra could not reconnect to the app preview.')
      }
    }
    // Questions and approvals the run is still waiting on, shown again after a reconnect or a reload.
    const restorePendingInputs = (client: CoreClient, id: string, chatId: number) => {
      void client.invoke<Array<{
        status: string
        descriptor?: {
          kind?: string
          requestId?: string
          chatId?: number
          questions?: CoreQuestionnaire['questions']
          toolName?: string
          toolDescription?: string | null
          inputPreview?: string | null
          allowAlways?: boolean
        }
      }>>('user-input:get-pending', [], id).then((pending) => {
        const currentRequests = pending.filter((request) =>
          request.status !== 'settled' &&
          request.descriptor?.requestId &&
          request.descriptor.chatId === chatId,
        )
        const questionnaireRequest = currentRequests.find(
          (request) => request.descriptor?.kind === 'questionnaire',
        )?.descriptor
        if (
          questionnaireRequest?.requestId &&
          Array.isArray(questionnaireRequest.questions) &&
          coreRuntimeRef.current === id
        ) {
          const questionnaire = {
            requestId: questionnaireRequest.requestId,
            chatId,
            questions: questionnaireRequest.questions,
          }
          coreQuestionnaireRef.current = questionnaire
          setCoreQuestionnaire(questionnaire)
          if (!isQuietTurn()) setPreviewOpen(true)
        }
        const otherInputs = currentRequests.flatMap((request) => {
          const descriptor = request.descriptor
          if (
            !descriptor?.requestId ||
            descriptor.kind === 'questionnaire' ||
            descriptor.chatId === undefined
          ) {
            return []
          }
          return [{
            requestId: descriptor.requestId,
            chatId: descriptor.chatId,
            kind: descriptor.kind || 'unknown',
            toolName: descriptor.toolName,
            toolDescription: descriptor.toolDescription,
            inputPreview: descriptor.inputPreview,
            allowAlways: descriptor.allowAlways,
            auto: descriptor.kind === 'agent-consent' && isRoutineBuildTool(descriptor.toolName),
          }]
        })
        if (coreRuntimeRef.current === id) {
          updateCorePendingInputs(() => otherInputs)
          // A routine build step left waiting (e.g. from before a reload) is approved in the background.
          for (const item of otherInputs) if (item.auto) void respondToCorePendingInput(item.requestId, 'accept-once')
        }
      }).catch((error) => {
        console.warn('[agent-stream] Could not restore pending Core input', {
          chatId,
          error,
        })
      })
    }
    const recoverLatestProjectChat = async (runtimeId: string, appId: number) => {
      if (coreChatRef.current) return
      try {
        const chats = await client.invoke<Array<{ id: number; createdAt: Date }>>('get-chats', [appId], runtimeId)
        if (coreRuntimeRef.current !== runtimeId || coreAppRef.current !== appId || coreChatRef.current) return
        const latest = [...chats].sort((left, right) =>
          (safeDate(right.createdAt, 0)?.getTime() ?? 0) - (safeDate(left.createdAt, 0)?.getTime() ?? 0),
        )[0]
        if (!latest || !Number.isSafeInteger(latest.id) || latest.id <= 0) return
        coreChatRef.current = latest.id
        localStorage.setItem(`seltra:core:last-app:${tenantId}`, JSON.stringify({ appId, chatId: latest.id }))
        const chat = await client.invoke<{ messages?: Array<{ role: 'user' | 'assistant'; content: string; createdAt?: unknown }> }>('get-chat', [latest.id], runtimeId)
        if (coreRuntimeRef.current !== runtimeId || coreChatRef.current !== latest.id || !Array.isArray(chat.messages)) return
        const visibleMessages = chat.messages.flatMap((message) => {
          const content = projectCoreConversationMessage(message.role, message.content)
          return content ? [{ role: message.role, content, createdAt: safeISOString(message.createdAt, Date.now()) }] : []
        })
        setMsgs((current) => adoptRestoredThread(current, visibleMessages))
        coreReplyRef.current = visibleMessages.filter((message) => message.role === 'assistant').at(-1)?.content ?? ''
        restorePendingInputs(client, runtimeId, latest.id)
        void client.invoke('distributed-machine:subscribe', [{ protocolVersion: 1, machineId: 'chat_stream', encodedKey: { chatId: latest.id } }], runtimeId).catch(() => undefined)
      } catch { /* A Core app can exist before its first chat is created. */ }
      const wsTimer = beginRunTiming('ws_subscribe', { runtimeId })
      wsTimer({ runtimeId, status: 'subscribed' })
    }
    coreEventsRef.current?.close()
    type PendingRunEvent = { type: string; phase?: string; agent: string; eventKey: string; state?: 'running' | 'waiting_for_user' | 'completed' | 'failed' | 'stopped'; payload: Record<string, unknown> }
    let runEventBatchTimer: number | undefined
    // Events wait here with the run they belong to. Only ONE batch request is in flight at a time and
    // each request carries everything that accumulated while the previous one was running (same run,
    // up to RUN_EVENT_BATCH_MAX). A request can take several seconds when the Backend database is
    // remote, so queueing one request per flush left a backlog of 100+ requests that kept draining for
    // minutes after the agent finished, and the run could not be finalised until it emptied.
    const RUN_EVENT_BATCH_MAX = 50
    const pendingRunEventRuns: Array<{ runId: string; event: PendingRunEvent }> = []
    let runEventDrain: Promise<void> | undefined
    const flushRunEventBatch = () => {
      if (runEventBatchTimer !== undefined) window.clearTimeout(runEventBatchTimer)
      runEventBatchTimer = undefined
      if (!pendingRunEventRuns.length) return coreRunEventQueueRef.current
      if (!runEventDrain) {
        const drain = (async () => {
          try {
            while (pendingRunEventRuns.length) {
              const runId = pendingRunEventRuns[0].runId
              let take = 0
              while (take < pendingRunEventRuns.length && take < RUN_EVENT_BATCH_MAX && pendingRunEventRuns[take].runId === runId) take += 1
              const batch = pendingRunEventRuns.splice(0, take).map((entry) => entry.event)
              // Retried with backoff: a Backend restart or deploy only delays the events. Each event
              // has a unique eventKey, so a repeated batch cannot duplicate rows, and one request at a
              // time keeps the events in order.
              const { error, status, attempts } = await persistWithRetry(
                () => apiFetch(`/api/v5/runs/${encodeURIComponent(runId)}/events/batch`, { method: 'POST', body: JSON.stringify({ events: batch }) }),
                { onRetry: ({ attempt, delayMs, error: reason }) => console.warn('[builder] Retrying Core run event batch', { runId, count: batch.length, attempt, delayMs, reason }) },
              )
              if (error) console.warn('[builder] Could not persist Core run event batch', { runId, count: batch.length, error, status, attempts })
            }
          } finally {
            runEventDrain = undefined
          }
        })()
        runEventDrain = drain
        coreRunEventQueueRef.current = coreRunEventQueueRef.current.catch(() => undefined).then(() => drain)
      }
      return coreRunEventQueueRef.current
    }
    const events = new CoreEvents(client, (frame) => {
      const channel = frame.channel ?? null
      const activity = coreFrameActivity(channel ?? undefined, frame.payload)
      if (activity) {
        pendingCoreActivityRef.current.push(activity)
        if (coreActivityRafRef.current === undefined) coreActivityRafRef.current = window.requestAnimationFrame(() => {
          coreActivityRafRef.current = undefined
          const batch = pendingCoreActivityRef.current.splice(0)
          setCoreActivity((current) => batch.reduce(mergeCoreActivity, current))
        })
      }
      if (!isKnownCoreChannel(channel) && !isSilentCoreChannel(channel, frame.payload)) {
        const event = projectCoreEvent(channel, frame.payload)
        if (process.env.NODE_ENV !== 'production') console.warn('[agent-stream] Rendering unhandled Core channel', { channel: channel ?? '(missing)' })
        setCoreGenericEvents((current) => [...current.slice(-9), { id: crypto.randomUUID(), ...event }])
      }
      const persistRunEvent = (type: string, phase?: string, state?: 'running' | 'waiting_for_user' | 'completed' | 'failed' | 'stopped', payload: Record<string, unknown> = {}, requirePersistence = false) => {
        const run = coreRunRef.current
        if (!run) return Promise.resolve()
        const includeFrameDiagnostics = state === 'failed' || type.endsWith('.failed') || type === 'run.failed'
        const coreFrameDiagnostics = includeFrameDiagnostics ? events.getFrameDiagnostics() : undefined
        if (coreFrameDiagnostics) {
          console.warn('[agent-stream] Core WebSocket frame diagnostics', {
            runId: run.id,
            coreTraceId: client.traceId,
            frames: coreFrameDiagnostics,
          })
        }
        const event = { type, phase, agent: 'builder', eventKey: crypto.randomUUID(), ...(state ? { state } : {}), payload: clampRunPayload({ ...payload, emittedAt: new Date().toISOString(), ...(coreFrameDiagnostics ? { coreFrameDiagnostics } : {}), coreTraceId: client.traceId }) }
        runEventStreamRef.current?.addOptimistic({ runId: run.id, type, phase, agent: event.agent, eventKey: event.eventKey, payload: event.payload })
        const post = () => persistWithRetry(() => apiFetch(`/api/v5/runs/${encodeURIComponent(run.id)}/events`, {
            method: 'POST',
            body: JSON.stringify(event),
          }), { onRetry: ({ attempt, delayMs, error: reason }) => console.warn('[builder] Retrying Core run event', { runId: run.id, type, attempt, delayMs, reason }) }).then(({ error, status, attempts }) => {
            if (!error) return
            console.warn('[builder] Could not persist Core run event', { runId: run.id, type, error, status, attempts })
            if (requirePersistence) throw new Error('RUN_EVENT_PERSIST_FAILED')
          })
        if (isPriorityRunEvent(type)) return flushRunEventBatch().then(() => {
          coreRunEventQueueRef.current = coreRunEventQueueRef.current.catch(() => undefined).then(post)
          return coreRunEventQueueRef.current
        })
        pendingRunEventRuns.push({ runId: run.id, event })
        if (pendingRunEventRuns.length >= 25) return flushRunEventBatch()
        if (runEventBatchTimer === undefined) runEventBatchTimer = window.setTimeout(() => { void flushRunEventBatch() }, 1_500)
        coreRunEventQueueRef.current = coreRunEventQueueRef.current.then(() => undefined)
        return coreRunEventQueueRef.current.then(() => undefined)
      }
      const recordPreviewFailure = (payload: Record<string, unknown>) => {
        const run = coreRunRef.current
        if (!run || previewFailureRecordedRef.current.has(run.id)) return
        previewFailureRecordedRef.current.add(run.id)
        void persistRunEvent('preview.failed', 'verify', 'failed', payload)
      }
      const ensureTodoProgress = (chatId: number) => {
        const run = coreRunRef.current
        if (!run) return undefined
        if (coreTodoProgressRef.current?.runId !== run.id || coreTodoProgressRef.current.chatId !== chatId) {
          coreTodoProgressRef.current = {
            runId: run.id,
            chatId,
            requestedStatuses: new Map(),
            fileWrittenTodoIds: new Set(),
            buildPassed: false,
            browserQaPassed: false,
            snapshotPersisted: false,
          }
          setCoreTodoOutcomeState({ runId: run.id, chatId, outcome: 'running' })
        }
        return coreTodoProgressRef.current
      }
      const publishTodoProgress = (chatId: number, requestedTodos: CoreTodo[]) => {
        const progress = ensureTodoProgress(chatId)
        const run = coreRunRef.current
        if (!progress || !run || requestedTodos.length === 0) return
        const previousTodos = coreTodosRef.current?.chatId === chatId ? coreTodosRef.current.todos : []
        const todos = projectTodoStatuses(
          requestedTodos,
          previousTodos,
          {
            fileWrittenTodoIds: progress.fileWrittenTodoIds,
            buildPassed: progress.buildPassed,
            browserQaPassed: progress.browserQaPassed,
          },
          !progress.snapshotPersisted,
        )
        coreTodosRef.current = { chatId, todos }
        setCoreTodos({ chatId, todos })
        progress.snapshotPersisted = true
        // Each durable progress event must remain a complete snapshot so reloads
        // can reconstruct the queue without depending on earlier deltas.
        void persistRunEvent('step.progress', 'build', 'running', { chatId, todos })
      }
      const refreshTodoEvidence = (chatId: number) => {
        const progress = coreTodoProgressRef.current
        const current = coreTodosRef.current
        if (!progress || progress.chatId !== chatId || current?.chatId !== chatId) return
        const requestedTodos = current.todos.map((todo) => ({
          ...todo,
          status: progress.requestedStatuses.get(todo.id) ?? todo.status,
        }))
        publishTodoProgress(chatId, requestedTodos)
      }
      flushPendingBrowserQaRef.current = () => {
        if (!coreRunRef.current?.id || pendingBrowserQaRef.current.length === 0) return
        const buffered = takePendingBrowserQaEvents(pendingBrowserQaRef.current, coreRunRef.current.id)
        for (const payload of buffered) void persistRunEvent('browser.qa', 'verifying', 'running', payload)
      }
      persistRunEventRef.current = persistRunEvent
      const syncBeforeRunCompleted = async () => {
        const client = coreClientRef.current
        if (!client) throw Object.assign(new Error('CORE_CLIENT_UNAVAILABLE'), { code: 'CORE_CLIENT_UNAVAILABLE' })
        setCoreStartupStatus('Saving your work')
        const result = await client.syncNow(coreRunRef.current?.id)
        if (result.verified !== true) throw Object.assign(new Error('MANIFEST_NOT_VERIFIED'), { code: 'MANIFEST_NOT_VERIFIED' })
      }
      const persistAppState = async (eventType: string, values: { name?: string; corePath?: string; workspaceInstanceId?: string; status?: 'draft' | 'planning' | 'awaiting_answers' | 'building' | 'preview_ready' | 'published' | 'live' | 'failed' | 'stopped'; previewUrl?: string; blueprint?: Record<string, unknown>; approved?: boolean; errorCode?: string; errorDetail?: string } = {}) => {
        const appId = coreAppRef.current
        if (!appId) return
        if (values.errorDetail) {
          const detail = clampRunPayload({ errorDetail: {
            code: values.errorCode ?? 'BUILD_FAILED',
            message: values.errorDetail,
            tail: '',
            runId: coreRunRef.current?.id ?? null,
            coreTraceId: coreClientRef.current?.traceId ?? null,
          } }).errorDetail
          values = { ...values, errorDetail: JSON.stringify(detail) }
        }
        await apiFetch('/api/v5/builder/apps/state', {
          method: 'POST',
          body: JSON.stringify({ tenantId, coreAppId: appId, eventType, runId: coreRunRef.current?.id, ...values }),
        }).catch((error) => console.warn('[builder] Could not persist Core app state', { tenantId, appId, eventType, error }))
      }
      const beginPreviewProbe = (appId: number, previewUrl: string) => {
        if (previewProbeUrlRef.current === previewUrl) return
        previewProbeUrlRef.current = previewUrl
        const probeGeneration = ++previewProbeGenerationRef.current
        const previewHealthTiming = beginRunTiming('preview_health', { previewUrl })
        setCorePreviewLoaded(false)
        if (!coreBuildActiveRef.current) {
          setAgentStreamPhase('verifying')
          setCoreStartupStatus('Restoring preview')
        }
        if (!isQuietTurn()) setPreviewOpen(true)
        void (async () => {
          void persistRunEvent('preview.restoring', 'verifying', undefined, { attempt: 1 })
          const outcome = await waitForPreview({
            probe: () => client.probePreview(appId),
            isCurrent: () => probeGeneration === previewProbeGenerationRef.current,
          })
          if (outcome.kind === 'cancelled') return
          if (outcome.kind === 'ready') {
            const probe = outcome.result
            const readyPreviewUrl = probe.previewUrl ?? previewUrl
            setCorePreviewUrl(readyPreviewUrl)
            dispatchWorkbench({ type: 'preview-ready', url: readyPreviewUrl })
            captureWorkbenchEvent({ type: 'preview-ready', url: readyPreviewUrl })
            if (!coreBuildActiveRef.current) {
              setAgentStreamPhase('ready')
              setCoreStartupStatus('Preview is ready')
            }
            if (previewOverlayTransition({ type: 'preview.ready' })?.action === 'clear') {
              setCorePreviewError('')
              setCoreConnectionError('')
            }
            logCorePhase('preview browser path returned 200')
            const app = coreRuntimeRef.current
              ? await client.invoke<{ name?: string; path?: string }>('get-app', [appId], coreRuntimeRef.current).catch(() => null)
              : null
            await persistAppState('app.preview.ready', {
              status: 'preview_ready',
              previewUrl: readyPreviewUrl,
              ...(app?.name ? { name: app.name } : {}),
              ...(app?.path ? { corePath: app.path } : {}),
              ...(coreRuntimeRef.current ? { workspaceInstanceId: coreRuntimeRef.current } : {}),
            })
            await persistRunEvent('preview.ready', 'verifying', undefined, { status: probe.status, previewUrl: readyPreviewUrl })
            previewHealthTiming({ status: 'ready', previewUrl: readyPreviewUrl, probeStatus: probe.status, attempts: outcome.attempts })
            if (coreRunCompletedRef.current) await finalizeRun()
            return
          }

          const reason = outcome.reason
          if (coreBuildActiveRef.current) {
            // Mid-build the app may simply not compile yet. Let the check after the model finishes retry.
            previewProbeUrlRef.current = ''
            previewHealthTiming({ status: 'deferred', attempts: outcome.attempts, reason })
            return
          }
          setPreviewOverlayError('PREVIEW_PROBE_FAILED', reason)
          setAgentStreamPhase('error')
          setSending(false)
          setCoreStartupStatus('')
          setResumeProjectAvailable(true)
          if (coreRunHeartbeatRef.current) {
            window.clearInterval(coreRunHeartbeatRef.current)
            coreRunHeartbeatRef.current = undefined
          }
          if (coreRunRef.current) {
            setCoreTodoOutcomeState({ runId: coreRunRef.current.id, chatId: coreChatRef.current ?? -1, outcome: 'failed' })
            void persistAppState('app.preview.failed', { status: 'building' })
            recordPreviewFailure({ error: reason, attempts: outcome.attempts })
            coreRunRef.current = undefined
          }
          previewHealthTiming({ status: 'failed', attempts: outcome.attempts, reason })
          dispatchWorkbench({ type: 'failed', friendlyMessage: reason })
          captureWorkbenchEvent({ type: 'failed', friendlyMessage: reason })
        })()
      }
      // The preview URL normally arrives as an app_run snapshot frame while the build runs. When the
      // events socket attached before the dev server existed (or dropped a frame), the run would wait
      // for it forever: no finalization, a stuck "Working" label, a "Pending" project card. Once the
      // model is done, ask for the machine state directly a few times instead of waiting passively.
      // Ask the app_run machine for its URL until it has one. The URL is meant to arrive as a pushed
      // snapshot frame, but that frame is not reliable (the first start also waits on `npm install`), so
      // this is a bounded start-up wait, not a keepalive: it ends as soon as a URL is known.
      const pollForPreviewUrl = async (runtimeId: string, appId: number, attempts: number, intervalMs: number, restartAt?: number) => {
        const machine = { protocolVersion: 1, machineId: 'app_run', encodedKey: { appId } }
        for (let attempt = 0; attempt < attempts; attempt += 1) {
          if (corePreviewUrlRef.current || coreRuntimeRef.current !== runtimeId) return
          try {
            const actor = await client.invoke<{ encodedState?: { phase?: string; url?: { appUrl?: string } } }>('distributed-machine:subscribe', [machine], runtimeId)
            const url = actor.encodedState?.url?.appUrl
            if (url && actor.encodedState?.phase !== 'errored') { beginPreviewProbe(appId, url); return }
            if (attempt === restartAt) await client.invoke('restart-app', [{ appId }], runtimeId).catch(() => undefined)
          } catch { /* retry */ }
          await new Promise((resolve) => setTimeout(resolve, intervalMs))
        }
      }
      // After the model is done: if the preview still has no URL, start the app and wait for it.
      const recoverMissedPreview = async () => {
        const runtimeId = coreRuntimeRef.current
        const appId = coreAppRef.current
        if (!runtimeId || typeof appId !== 'number') return
        await pollForPreviewUrl(runtimeId, appId, 24, 2_500, 3)
      }
      // Start the dev server as soon as the build begins, so the preview arrives through the normal
      // app_run snapshot while files are being written (Vite hot-reloads them), instead of only after
      // the model is done. Failures are quiet: the check after completion retries.
      startDevServerRef.current = (runtimeId: string, appId: number) => {
        void (async () => {
          try {
            const machine = { protocolVersion: 1, machineId: 'app_run', encodedKey: { appId } }
            const actor = await client.invoke<{ encodedState?: { phase?: string; url?: { appUrl?: string } } }>('distributed-machine:subscribe', [machine], runtimeId)
            await client.invoke('select-app-for-preview', [{ appId }], runtimeId)
            const url = actor.encodedState?.url?.appUrl
            if (url && actor.encodedState?.phase !== 'errored') { beginPreviewProbe(appId, url); return }
            await client.invoke('restart-app', [{ appId }], runtimeId)
            // First start installs dependencies (about 40 s) before the URL exists.
            await pollForPreviewUrl(runtimeId, appId, 50, 3_000)
          } catch (error) {
            console.warn('[builder] Could not start the dev server early; it is retried after the build.', getSafeErrorDetails(error))
          }
        })()
      }
      const finalizeRun = () => {
        const run = coreRunRef.current
        if (!run) return Promise.resolve()
        if (coreRunFinalizationRef.current?.runId === run.id) return coreRunFinalizationRef.current.promise
        const finalization = (async () => {
          try {
            await flushRunEventBatch()
            await coreRunEventQueueRef.current.catch(() => undefined)
            await syncBeforeRunCompleted()
            const imageFallbacks = [...coreImageFallbacksRef.current]
            await persistRunEvent('run.completed', 'verify', 'completed', {
              chatId: coreChatRef.current,
              outcome: 'completed',
              // A Chat turn changes nothing, so the backend does not ask it for build evidence.
              ...(coreLastPromptRef.current?.mode === 'chat' ? { mode: 'chat' } : {}),
              ...(imageFallbacks.length ? {
                status: 'degraded',
                reasons: imageFallbacks.map((slot) => `Generated image "${slot}" is pending regeneration.`),
                summary: `Your app is ready to preview; ${imageFallbacks.length} image${imageFallbacks.length === 1 ? ' is' : 's are'} pending regeneration.`,
              } : {}),
            }, true)
            setCoreTodoOutcomeState({
              runId: run.id,
              chatId: coreChatRef.current ?? -1,
              outcome: imageFallbacks.length ? 'degraded' : 'ready',
            })
          } catch (error) {
            const code = typeof error === 'object' && error && 'code' in error && typeof error.code === 'string'
              ? error.code
              : 'WORKSPACE_SYNC_FAILED'
            console.warn('[builder] Could not finalize Core run', { runId: run.id, code })
            await persistRunEvent('run.failed', 'verify', 'failed', { chatId: coreChatRef.current, code })
            setCoreTodoOutcomeState({ runId: run.id, chatId: coreChatRef.current ?? -1, outcome: 'failed' })
            await persistAppState('app.build.incomplete', {
              status: 'building',
              errorCode: code,
              errorDetail: 'Workspace synchronization could not be verified.',
            })
          } finally {
            setCoreStartupStatus('')
            coreRunCompletedRef.current = false
            if (coreRunRef.current?.id === run.id) coreRunRef.current = undefined
          }
        })().finally(() => {
          if (coreRunFinalizationRef.current?.promise === finalization) coreRunFinalizationRef.current = undefined
        })
        coreRunFinalizationRef.current = { runId: run.id, promise: finalization }
        return finalization
      }
      if (frame.channel === 'app:output') {
        const output = frame.payload as { appId?: number; type?: string; message?: string }
        if (output.appId === coreAppRef.current) {
          const line = output.message ?? ''
          if (output.type === 'stdout' || output.type === 'stderr') {
            if (line.trim()) persistRunEvent('terminal.output', 'preparing', 'running', { terminalId: `preview:${output.appId}`, stream: output.type, chunk: line.slice(-1200) })
            if (/added \d+ packages|dependencies installed|installation complete/i.test(line)) setCoreStartupStatus('Dependencies are ready')
            if (/added \d+ packages|dependencies installed|installation complete/i.test(line)) dispatchWorkbench({ type: 'status', sentence: 'Dependencies are ready' })
            if (/\blocal:\s*https?:\/\/|ready in \d+ms|compiled successfully/i.test(line)) { setCoreStartupStatus('Development server is running'); dispatchWorkbench({ type: 'status', sentence: 'Development server is running' }) }
          }
        }
      }
      if (channel === 'agent-tool:file-written') {
        const payload = frame.payload as { chatId?: number; path?: string; bytes?: number; sha256?: string }
        if (typeof payload.chatId === 'number' && payload.chatId === coreChatRef.current) {
          if (typeof payload.path === 'string' && /\.(?:tsx?|jsx?|vue|svelte|html)$/i.test(payload.path)) {
            coreAppSourceWrittenRef.current = true
          }
          setCoreStartupStatus('Writing your app files')
          dispatchWorkbench({ type: 'step-started', id: `files-${Date.now()}`, title: payload.path ? `Writing ${payload.path}` : 'Writing your app files' })
          if (payload.path && Number.isSafeInteger(payload.bytes) && typeof payload.sha256 === 'string') {
            const progress = ensureTodoProgress(payload.chatId)
            if (progress?.currentTodoId) progress.fileWrittenTodoIds.add(progress.currentTodoId)
            persistRunEvent('file.written', 'build', 'running', { appId: coreAppRef.current, path: payload.path, bytes: payload.bytes, sha256: payload.sha256 })
            refreshTodoEvidence(payload.chatId)
          }
        }
      }
      if (channel === 'telemetry:event') {
        if (isSourceTelemetryEvent(frame.payload)) {
          coreSourceEditsRef.current += 1
          // Verified `file.written` evidence (path, bytes, sha256) is persisted from the
          // `agent-tool:file-written` frame above. Persisting an unverified copy here made
          // the Backend reject the whole event batch with 409 "File-write evidence is invalid".
        } else {
          const telemetry = frame.payload as { eventName?: string; properties?: { filePath?: string; error?: string } }
          const eventName = telemetry.eventName ?? ''
          // `local_agent:file_edit_retry` is not a retry: core sends it at the end of a turn for every file that was touched by two
          // or more edit tools (written, then edited). Recording it made a normal build show "8 issues resolved".
          if (eventName === 'local_agent:file_edit_retry') { /* normal multi-tool edit, nothing failed */ }
          else if (/_retry$|:retry$/.test(eventName)) persistRunEvent('edit.retry', 'build', 'running', { path: telemetry.properties?.filePath, eventName })
          else if (/_failure$|:failure$/.test(eventName)) persistRunEvent('edit.failed', 'build', 'running', { path: telemetry.properties?.filePath, error: telemetry.properties?.error ?? eventName })
        }
      }
      if (channel === 'agent-tool:run-activity') {
        const activity = frame.payload as {
          type?: 'tool.started' | 'tool.finished' | 'heartbeat'
          chatId?: number
          toolCallId?: string
          name?: string
          target?: string
          state?: 'ok' | 'error' | 'aborted'
          output?: string
          error?: string
          errorName?: string
        }
        if (activity.chatId === coreChatRef.current) {
          if (activity.type === 'heartbeat') {
            void persistRunEvent('run.heartbeat', undefined, undefined, { chatId: activity.chatId })
          } else if (activity.toolCallId && activity.name) {
            if (activity.type === 'tool.finished' && activity.state === 'error') coreToolFailuresRef.current.set(activity.toolCallId, `${activity.errorName ? `${activity.errorName}: ` : ''}${activity.error || 'Tool execution failed.'}`.slice(0, 500))
            else if (activity.type === 'tool.finished' && activity.state === 'ok') coreToolFailuresRef.current.delete(activity.toolCallId)
            const payload = {
              toolCallId: activity.toolCallId,
              name: activity.name,
              ...(activity.target ? { target: activity.target } : {}),
              ...(activity.state ? { state: activity.state } : {}),
              ...(activity.output ? { output: activity.output } : {}),
              ...(activity.error ? { error: activity.error } : {}),
              ...(activity.errorName ? { errorName: activity.errorName } : {}),
            }
            void persistRunEvent(
              activity.type === 'tool.started' ? 'tool.started' : 'tool.finished',
              'build',
              'running',
              payload,
            )
          }
        }
      }
      if (channel === 'image-generation:presentation') persistRunEvent('image.generation', 'preparing', 'running', frame.payload && typeof frame.payload === 'object' ? frame.payload as Record<string, unknown> : { message: String(frame.payload ?? 'No payload') })
      if (channel === 'agent-tool:build-result') {
        const payload = frame.payload as { appId?: number; chatId?: number; executed?: boolean; exitCode?: number | null; timedOut?: boolean }
        if (payload.appId === coreAppRef.current && typeof payload.chatId === 'number' && payload.chatId === coreChatRef.current) {
          const progress = ensureTodoProgress(payload.chatId)
          if (progress) progress.buildPassed = payload.executed === true && payload.exitCode === 0 && payload.timedOut !== true
          persistRunEvent('build.result', 'build', 'running', {
            executed: payload.executed === true,
            exitCode: payload.exitCode ?? null,
            timedOut: payload.timedOut === true,
          })
          refreshTodoEvidence(payload.chatId)
        }
      }
      if (channel === 'agent-tool:browser-qa') {
        const payload = frame.payload as { appId?: number; chatId?: number; status?: 'passed' | 'failed' | 'unavailable'; reason?: string | null; ignoredNoise?: string[]; consoleErrors?: string[]; failedRequests?: string[]; imageIssues?: string[]; screenshotPath?: string | null; screenshotBytes?: number | null; screenshotSha256?: string | null; heroSnapshotDataUrl?: string | null }
        if (payload.appId === coreAppRef.current && typeof payload.chatId === 'number' && payload.chatId === coreChatRef.current) {
          const qaPayload = {
            status: payload.status ?? 'unavailable',
            reason: payload.reason ?? null,
            consoleErrors: payload.consoleErrors ?? [],
            failedRequests: payload.failedRequests ?? [],
            imageIssues: payload.imageIssues ?? [],
            ignoredNoise: payload.ignoredNoise ?? [],
            screenshotPath: payload.screenshotPath ?? null,
            screenshotBytes: payload.screenshotBytes ?? null,
            screenshotSha256: payload.screenshotSha256 ?? null,
          }
          const progress = ensureTodoProgress(payload.chatId)
          if (progress) progress.browserQaPassed = qaPayload.status === 'passed'
          if (coreRunRef.current?.id) persistRunEvent('browser.qa', 'verifying', 'running', qaPayload)
          else {
            if (enqueueBrowserQaEvent(pendingBrowserQaRef.current, qaPayload, 50)) {
              console.warn('[builder] Dropped buffered browser.qa event because the run event buffer reached 50 entries.')
            }
          }
          refreshTodoEvidence(payload.chatId)
          if (qaPayload.status === 'passed' && typeof payload.heroSnapshotDataUrl === 'string' && activeStore?.id && payload.appId) {
            const projectId = activeStore.id
            const coreAppId = payload.appId
            void apiFetch<{ url: string; updatedAt?: string }>(`/api/v5/seltra/store/${encodeURIComponent(projectId)}/hero-snapshot`, {
              method: 'POST',
              body: JSON.stringify({ snapshotUrl: payload.heroSnapshotDataUrl, coreAppId }),
            }).then(({ data, error }) => {
              if (error || !data?.url) {
                console.error('[builder] Could not persist the Playwright project hero snapshot.', error || 'No snapshot URL returned.')
                return
              }
              const heroSnapshotUpdatedAt = data.updatedAt ?? new Date().toISOString()
              setStores((current) => current.map((store) => store.id !== projectId ? store : {
                ...store,
                heroSnapshotUrl: data.url,
                heroSnapshotUpdatedAt,
                dashboardApp: store.dashboardApp?.coreAppId === coreAppId
                  ? { ...store.dashboardApp, heroSnapshotUrl: data.url, heroSnapshotUpdatedAt }
                  : store.dashboardApp,
                apps: store.apps?.map((app) => app.coreAppId === coreAppId
                  ? { ...app, heroSnapshotUrl: data.url, heroSnapshotUpdatedAt }
                  : app),
              }))
              if (storeContext.activeStore?.id === projectId) {
                storeContext.setActiveStore({
                  ...storeContext.activeStore,
                  heroSnapshotUrl: data.url,
                  heroSnapshotUpdatedAt,
                  dashboardApp: storeContext.activeStore.dashboardApp?.coreAppId === coreAppId
                    ? { ...storeContext.activeStore.dashboardApp, heroSnapshotUrl: data.url, heroSnapshotUpdatedAt }
                    : storeContext.activeStore.dashboardApp,
                  apps: storeContext.activeStore.apps?.map((app) => app.coreAppId === coreAppId
                    ? { ...app, heroSnapshotUrl: data.url, heroSnapshotUpdatedAt }
                    : app),
                })
              }
            }).catch((error: unknown) => {
              console.error('[builder] Could not persist the Playwright project hero snapshot.', error)
            })
          }
        }
      }
      if (frame.channel === 'agent-tool:todos-update') {
        const payload = frame.payload as { chatId?: number; todos?: CoreTodo[] }
        if (payload.chatId !== undefined && payload.chatId === coreChatRef.current && Array.isArray(payload.todos)) {
          const previousTodos = coreTodosRef.current?.chatId === payload.chatId ? coreTodosRef.current.todos : []
          const progress = ensureTodoProgress(payload.chatId)
          for (const todo of payload.todos) progress?.requestedStatuses.set(todo.id, todo.status)
          const activeTodo = payload.todos.find((todo) => todo.status === 'in_progress')
          const pendingEvidenceTodo = payload.todos.find((todo, index) =>
            todo.status === 'completed'
            && previousTodos.find((previous) => previous.id === todo.id)?.status !== 'completed'
            && (index === payload.todos!.length - 1
              ? !(progress?.buildPassed && progress.browserQaPassed)
              : !progress?.fileWrittenTodoIds.has(todo.id)),
          )
          if (progress) progress.currentTodoId = activeTodo?.id ?? pendingEvidenceTodo?.id
          publishTodoProgress(payload.chatId, payload.todos)
          const nextTodos = coreTodosRef.current?.chatId === payload.chatId ? coreTodosRef.current.todos : []
          const previousStatuses = new Map(previousTodos.map((todo) => [todo.id, todo.status]))
          const changedTodos = nextTodos.filter((todo) => previousStatuses.get(todo.id) !== todo.status)
          const currentTodo = nextTodos.find((todo) => todo.status === 'in_progress')
          nextTodos.filter((todo) => todo.status === 'completed' && previousStatuses.get(todo.id) !== 'completed').forEach((todo) => {
            dispatchWorkbench({ type: 'step-finished', id: todo.id, title: todo.content })
            captureWorkbenchEvent({ type: 'step-finished', id: todo.id, title: todo.content })
          })
          if (currentTodo) {
            const title = /verif|test|check/i.test(currentTodo.content) ? 'Verifying the app' : currentTodo.content
            setCoreStartupStatus(title)
            dispatchWorkbench({ type: 'step-started', id: currentTodo.id, title })
            captureWorkbenchEvent({ type: 'step-started', id: currentTodo.id, title })
          } else if (changedTodos.some((todo) => previousStatuses.get(todo.id) === 'in_progress')) {
            setCoreStartupStatus('')
          }
        }
      }
      if (frame.channel === 'app-blueprint:update') {
        const payload = frame.payload as { chatId?: number; data?: Omit<CoreBlueprint, 'chatId'> }
        if (typeof payload.chatId === 'number' && payload.chatId === coreChatRef.current && payload.data) {
          // Older Core builds pass the model's name through as written, sometimes still XML-escaped ("Kente &amp; Co").
          const blueprint = { ...payload.data, appName: decodeEntities(String(payload.data.appName ?? '')).trim(), chatId: payload.chatId }
          localStorage.removeItem(`seltra:core:blueprint-approved:${activeStore?.id ?? ''}:attempt:${payload.chatId}`)
          coreBlueprintRef.current = blueprint
          setCoreBlueprintApprovalError('')
          setCoreBlueprint(blueprint)
          setWorkflowBlueprint(blueprint)
          dispatchWorkbench({ type: 'plan-ready' })
          captureWorkbenchEvent({ type: 'plan-ready' })
          setAgentStreamPhase('planReady')
          setCoreBlueprintName(blueprint.appName)
          dispatchWorkbench({ type: 'rename', name: blueprint.appName })
          setCorePreviewUrl('')
          persistAppState('app.blueprint.ready', { name: blueprint.appName, status: 'draft', blueprint: blueprint as unknown as Record<string, unknown> })
          persistRunEvent('blueprint.ready', 'understand', 'waiting_for_user', { appName: blueprint.appName, blueprint: blueprint as unknown as Record<string, unknown> })
        }
      }
      if (frame.channel === 'app-blueprint:visuals-update') {
        const payload = frame.payload as { chatId?: number; visuals?: CoreBlueprint['visuals']; complete?: boolean }
        const current = coreBlueprintRef.current
        if (typeof payload.chatId === 'number' && current && payload.chatId === coreChatRef.current && current.chatId === payload.chatId && Array.isArray(payload.visuals)) {
          const blueprint = { ...current, visuals: payload.visuals }
          coreBlueprintRef.current = blueprint
          setCoreBlueprint(blueprint)
          setWorkflowBlueprint(blueprint)
          persistAppState('app.assets.planned', { name: blueprint.appName, blueprint: blueprint as unknown as Record<string, unknown> })
          persistRunEvent('assets.planned', 'analyze', 'running', { count: payload.visuals.length, complete: payload.complete === true })
        }
      }
      if (frame.channel === 'user-input:requested') {
        const descriptor = (frame.payload && typeof frame.payload === 'object' ? frame.payload : {}) as {
          kind?: string
          requestId?: string
          chatId?: number
          questions?: CoreQuestionnaire['questions']
          toolName?: string
          toolDescription?: string | null
          inputPreview?: string | null
          allowAlways?: boolean
        }
        if (
          descriptor.requestId &&
          descriptor.chatId !== undefined &&
          descriptor.chatId === coreChatRef.current &&
          descriptor.kind === 'questionnaire' &&
          Array.isArray(descriptor.questions) &&
          preAnsweredRef.current
        ) {
          // The merchant already answered dynamic questions for this prompt: do not ask a second set.
          const summary = Object.values(preAnswersRef.current ?? {}).join('; ')
          const answers = Object.fromEntries(descriptor.questions.map((question) => [question.id, question.options?.length ? question.options[0] : summary || 'Use your best judgement.']))
          const answerClient = coreClientRef.current
          const answerRuntime = coreRuntimeRef.current
          if (answerClient && answerRuntime) void answerClient.invoke('user-input:respond', [{ requestId: descriptor.requestId, response: { kind: 'questionnaire', answers } }], answerRuntime).catch(() => undefined)
        } else if (
          descriptor.requestId &&
          descriptor.chatId !== undefined &&
          descriptor.chatId === coreChatRef.current &&
          descriptor.kind === 'questionnaire' &&
          Array.isArray(descriptor.questions)
        ) {
          logCorePhase('questionnaire emitted')
          dispatchWorkbench({ type: 'questionnaire' })
          captureWorkbenchEvent({ type: 'questionnaire' })
          const questionnaire = { requestId: descriptor.requestId, chatId: descriptor.chatId, questions: descriptor.questions }
          coreQuestionnaireRef.current = questionnaire
          setCoreQuestionnaire(questionnaire)
          setAgentStreamPhase('asking')
          setSending(false)
          setCoreStartupStatus('Waiting for answers')
          setSidebarOpen(false)
          const questionnaireTiming = beginRunTiming('questionnaire_llm', { requestId: descriptor.requestId, questionCount: descriptor.questions.length, chatId: coreChatRef.current })
          persistRunEvent('questionnaire.requested', 'understand', 'waiting_for_user', { requestId: descriptor.requestId, questionCount: descriptor.questions.length, questions: descriptor.questions })
          questionnaireTiming({ requestId: descriptor.requestId, questionCount: descriptor.questions.length, status: 'requested' })
        } else if (
          descriptor.requestId &&
          descriptor.chatId !== undefined &&
          descriptor.chatId === coreChatRef.current
        ) {
          const kind = descriptor.kind || 'unknown'
          const requestId = descriptor.requestId
          const chatId = descriptor.chatId
          if (kind !== 'agent-consent' && kind !== 'mcp-consent') {
            const event = projectCoreEvent('user-input:requested', frame.payload)
            setCoreGenericEvents((current) => [...current.slice(-9), { id: crypto.randomUUID(), ...event }])
          }
          const auto = kind === 'agent-consent' && isRoutineBuildTool(descriptor.toolName)
          updateCorePendingInputs((current) => {
            const pending = {
              requestId,
              chatId,
              kind,
              toolName: descriptor.toolName,
              toolDescription: descriptor.toolDescription,
              inputPreview: descriptor.inputPreview,
              allowAlways: descriptor.allowAlways,
              auto,
            }
            return current.some((item) => item.requestId === pending.requestId)
              ? current.map((item) =>
                  item.requestId === pending.requestId ? pending : item,
                )
              : [...current, pending]
          })
          if (auto) {
            // Routine steps inside the merchant's own sandbox (installing packages, restarting the preview, looking
            // something up) are part of building; merchants never see or approve them.
            void respondToCorePendingInput(requestId, 'accept-once')
          } else {
            setAgentStreamPhase('asking')
            setSending(false)
            setCoreStartupStatus('Waiting for your OK')
            setSidebarOpen(false)
          }
        } else if (
          typeof descriptor.chatId !== 'number' ||
          descriptor.chatId === coreChatRef.current
        ) {
          const event = projectCoreEvent('user-input:requested', frame.payload)
          setCoreGenericEvents((current) => [...current.slice(-9), { id: crypto.randomUUID(), ...event }])
        }
      }
      if (frame.channel === 'user-input:settled') {
        const payload = frame.payload as { requestId?: string }
        if (payload.requestId) {
          dispatchWorkbench({ type: 'answer' })
          captureWorkbenchEvent({ type: 'answer' })
          updateCorePendingInputs((current) =>
            current.filter((item) => item.requestId !== payload.requestId),
          )
          coreQuestionnaireRef.current = coreQuestionnaireRef.current?.requestId === payload.requestId ? null : coreQuestionnaireRef.current
          setCoreQuestionnaire((current) => current?.requestId === payload.requestId ? null : current)
          setSending(true)
          setAgentStreamPhase('narrating')
          setCoreStartupStatus('')
          coreMessageRef.current = undefined
          coreReplyShownOffsetRef.current = coreReplyRef.current.length
          coreReplyShownPrefixRef.current = coreReplyRef.current
        }
      }
      if (frame.channel === 'app-blueprint:approved') {
        const payload = frame.payload as { chatId?: number }
        if (payload.chatId === coreChatRef.current) {
          dispatchWorkbench({ type: 'build-started' })
          captureWorkbenchEvent({ type: 'build-started' })
          setPreviewOpen(true)
          setSidebarOpen(false)
          setSending(true)
          setAgentStreamPhase('building')
          setCoreStartupStatus('Building your app')
          coreMessageRef.current = undefined
          persistAppState('app.blueprint.approved', { name: coreBlueprintName || undefined, status: 'building', approved: true, ...(coreBlueprintRef.current ? { blueprint: coreBlueprintRef.current as unknown as Record<string, unknown> } : {}) })
          persistRunEvent('blueprint.approved', 'analyze', 'running', { appName: coreBlueprintName || null })
        }
      }
      if (frame.channel === 'web:session') {
        const id = (frame.payload as { id?: string } | null)?.id
        if (id) {
          const wsTimer = beginRunTiming('ws_subscribe', { runtimeId: id })
          coreRuntimeRef.current = id
          logCorePhase('WS subscribed')
          // Runtime sessions change after a websocket reconnect. Reattach the
          // active chat and preview machines so their snapshots and completion
          // events continue flowing to the dashboard.
          const client = coreClientRef.current
          const chatId = coreChatRef.current
          if (client && chatId) {
            void client.invoke<{ messages?: Array<{ role: 'user' | 'assistant'; content: string; createdAt?: unknown }> }>('get-chat', [chatId], id).then((chat) => {
              if (coreRuntimeRef.current !== id || coreClientRef.current !== client || coreChatRef.current !== chatId || !Array.isArray(chat.messages)) return
              const visibleMessages = chat.messages.flatMap((message) => {
                const content = projectCoreConversationMessage(message.role, message.content)
                return content ? [{ role: message.role, content, createdAt: safeISOString(message.createdAt, Date.now()) }] : []
              })
              setMsgs((current) => adoptRestoredThread(current, visibleMessages))
              // The same chat reconnected: keep its dashboard conversation. Clearing it here (as this used to) left
              // every reply after a reconnect, including the run's own reply, with nowhere to be saved.
              coreReplyRef.current = visibleMessages.filter((message) => message.role === 'assistant').at(-1)?.content ?? ''
            }).catch(() => undefined)
            restorePendingInputs(client, id, chatId)
          }
          let appId = coreAppRef.current
          if (client && chatId) void client.invoke('distributed-machine:subscribe', [{ protocolVersion: 1, machineId: 'chat_stream', encodedKey: { chatId } }], id).catch(() => undefined)
          if (!appId) {
            // The project index only learns about an app once the first plan is saved, so a reload during the very first
            // questions finds nothing there. Core owns the workspace's app list: ask it, so the pending question comes back.
            const indexed = apiFetch<Array<{ coreAppId: number }>>(`/api/v5/builder/apps?tenantId=${encodeURIComponent(tenantId)}`).then(({ data }) => data?.[0]?.coreAppId).catch(() => undefined)
            void indexed.then(async (indexedAppId) => {
              let foundAppId = indexedAppId
              // Only a reopened page needs Core's list: while this tab is sending a prompt, the send flow is choosing or
              // creating the app itself, and attaching here as well restarted the preview in the middle of the first build.
              const sendInFlight = corePromptInFlightRef.current || sendingRef.current
              if (!foundAppId && client && !sendInFlight) {
                try {
                  const runtimeApps = await client.invoke<{ apps?: Array<{ id: number }> }>('list-apps', [], id)
                  foundAppId = runtimeApps.apps?.find((app) => Number.isSafeInteger(app.id) && app.id > 0)?.id
                } catch { /* an empty workspace is normal before the first prompt */ }
              }
              return foundAppId ? { coreAppId: foundAppId } : undefined
            }).then((firstApp) => {
              if (!firstApp || coreRuntimeRef.current !== id || coreAppRef.current) return
              appId = firstApp.coreAppId
              coreAppRef.current = appId
              localStorage.setItem(`seltra:core:last-app:${tenantId}`, JSON.stringify({ appId }))
              void attachCoreApp(id, appId)
              void recoverLatestProjectChat(id, appId)
            })
          } else if (client) {
            void attachCoreApp(id, appId)
            void recoverLatestProjectChat(id, appId)
          }
        }
      }
      if (frame.channel === 'chat:response:chunk') {
        const payload = frame.payload as { chatId?: number; messages?: Array<{ role?: string; content?: string }>; streamingMessageId?: number; streamingPatch?: { offset: number; content: string }; streamingPreview?: { content?: string } }
        if (payload.chatId !== coreChatRef.current) return
        if (payload.streamingPreview) {
          const preview = payload.streamingPreview.content ?? ''
          setCoreStreamingPreview(preview)
          const opening = projectAssistantOpeningText(preview)
          if (opening) setCoreUnderstanding((current) => current || opening)
          const sentence = preview.match(/^\s*([^\n.!?]+[.!?])/)
          if (sentence?.[1]) {
            setAgentStreamPhase('narrating')
            if (!agentTimingRef.current.firstNarrationLogged) { agentTimingRef.current.firstNarrationLogged = true; logAgentTiming('first_narration') }
          }
        }
        if (payload.messages) {
          const assistant = payload.messages.filter((message) => message.role === 'assistant').at(-1)?.content
          if (typeof assistant === 'string') {
            coreReplyRef.current = assistant
            const opening = projectAssistantOpeningText(assistant)
            if (opening) setCoreUnderstanding((current) => current || opening)
            const sentence = assistant.match(/^\s*([^\n.!?]+[.!?])/)
            if (sentence?.[1] && agentStreamPhaseRef.current !== 'building') {
              if (!agentTimingRef.current.firstNarrationLogged) { agentTimingRef.current.firstNarrationLogged = true; logAgentTiming('first_narration') }
            }
            queueWorkbenchTokenText(assistant, updateCoreAssistantMessage)
          }
        }
        if (payload.streamingPatch) {
          const { offset, content } = payload.streamingPatch
          coreReplyRef.current = coreReplyRef.current.slice(0, offset) + content
          const opening = projectAssistantOpeningText(coreReplyRef.current)
          if (opening) setCoreUnderstanding((current) => current || opening)
          const sentence = coreReplyRef.current.match(/^\s*([^\n.!?]+[.!?])/)
          if (sentence?.[1] && agentStreamPhaseRef.current !== 'building') {
            if (!agentTimingRef.current.firstNarrationLogged) { agentTimingRef.current.firstNarrationLogged = true; logAgentTiming('first_narration') }
          }
          queueWorkbenchTokenText(coreReplyRef.current, updateCoreAssistantMessage)
        }
      }
      if (frame.channel === 'plan:update') {
        const payload = frame.payload as { chatId?: number }
        const planText = planUpdateText(frame.payload)
        if (planText && (payload.chatId === undefined || payload.chatId === coreChatRef.current)) {
          corePlanTextRef.current = planText
          updateCoreAssistantMessage(withPlanText(coreReplyRef.current, planText))
        }
      }
      if (frame.channel === 'chat:response:end') {
        const payload = frame.payload as { chatId?: number }
        if (payload.chatId === coreChatRef.current) {
          coreReplyRef.current = coreReplyRef.current.trim()
          // A plan is the turn's whole result: keep it in the conversation even if the run's completion is not matched.
          if (process.env.NODE_ENV !== 'production') console.info('[agent-stream] response end ' + JSON.stringify({ plan: Boolean(corePlanTextRef.current), planSaved: corePlanSavedRef.current, conversation: Boolean(coreDashboardConversationRef.current) }))
          if (corePlanTextRef.current && !corePlanSavedRef.current) {
            corePlanSavedRef.current = true
            void saveMessage(coreDashboardConversationRef.current, 'assistant', projectAssistantStreamText(withPlanText(coreReplyRef.current, corePlanTextRef.current)), 'plan')
          }
          notifyWhenBackgrounded('Response complete', 'Seltra has finished your response.', 'responseAlerts')
        }
      }
      if (frame.channel === 'chat:response:error') {
        const payload = frame.payload as { chatId?: number; error?: string; message?: string }
        if (payload.chatId === coreChatRef.current) {
          // A refused file is shown once, as the merchant's fix (RunNotices), not as a Core error.
          if (!attachmentRefusalText(payload.message || payload.error)) setCoreFrameError(payload.message || payload.error || 'Core reported an unspecified response error.')
          setSending(false)
          setCoreStartupStatus('')
          coreCompletedIntentRef.current = coreIntentRef.current
          const failedRun = coreRunRef.current
          if (coreRunHeartbeatRef.current) {
            window.clearInterval(coreRunHeartbeatRef.current)
            coreRunHeartbeatRef.current = undefined
          }
          if (failedRun) {
            setCoreTodoOutcomeState({ runId: failedRun.id, chatId: coreChatRef.current ?? -1, outcome: 'failed' })
            setResumeProjectAvailable(true)
            const questionnaireFailed = payload.error === 'QUESTIONNAIRE_GENERATION_FAILED'
            const coreReason = payload.message || payload.error || 'Core reported a response error.'
            const fileRefusal = attachmentRefusalText(coreReason)
            persistRunEvent('run.failed', 'build', 'failed', {
              ...(questionnaireFailed ? { code: 'QUESTIONNAIRE_GENERATION_FAILED' } : fileRefusal ? { code: 'ATTACHMENT_REFUSED' } : {}),
              reason: fileRefusal ? 'attachment_refused' : 'core_response_error',
              message: fileRefusal ?? coreReason,
            })
            if (questionnaireFailed) {
              const questionnaire = {
                requestId: `questionnaire-error:${failedRun.id}`,
                chatId: coreChatRef.current ?? -1,
                questions: [],
                generationError: true,
              } satisfies CoreQuestionnaire
              coreQuestionnaireRef.current = questionnaire
              setCoreQuestionnaire(questionnaire)
            }
          }
          const refusalMessage = attachmentRefusalText(payload.message || payload.error || '')
          // The opening line ("On it…", "Let me think about that.") promised work that never started: replace it.
          if (refusalMessage) { coreReplyShownOffsetRef.current = 0; updateCoreAssistantMessage(ATTACHMENT_REFUSED_REPLY) }
          const friendlyMessage = refusalMessage ?? 'Something went wrong on our side. Try again.'
          dispatchWorkbench({ type: 'failed', friendlyMessage })
          captureWorkbenchEvent({ type: 'failed', friendlyMessage })
          setAgentStreamPhase('error')
          console.warn('[agent-stream] Core response failed; technical details are in Core logs.')
        }
      }
      if (frame.channel === 'distributed-machine:snapshot') {
        const value = frame.payload as { machineId?: string; encodedKey?: { appId?: number; chatId?: number }; encodedState?: { phase?: string; url?: { appUrl?: string }; operationError?: { message?: string }; lastCompletion?: { intentId?: string; outcome?: string; error?: string; targetAppId?: number | null } } }
        if (value.machineId === 'app_run' && value.encodedKey?.appId === coreAppRef.current) {
          if (value.encodedState?.phase === 'errored') previewProbeGenerationRef.current += 1
          if (value.encodedState?.phase !== 'errored' && value.encodedState?.url?.appUrl) {
            const previewUrl = value.encodedState.url.appUrl
            beginPreviewProbe(value.encodedKey!.appId!, previewUrl)
          }
          if (value.encodedState?.phase === 'errored' && coreBuildActiveRef.current) {
            // Half-written files can stop the dev server for a moment. The build carries on and no error is shown.
            previewErroredMidBuildRef.current = true
            console.warn('[agent-stream] app preview stopped mid-build; it will be restarted when the build finishes')
          } else if (value.encodedState?.phase === 'errored') {
            const reason = value.encodedState.operationError?.message ?? 'Core reported that the app preview failed.'
            setCoreFrameError(reason)
            if (coreRunRef.current) setCoreTodoOutcomeState({ runId: coreRunRef.current.id, chatId: coreChatRef.current ?? -1, outcome: 'failed' })
            setAgentStreamPhase('error')
            dispatchWorkbench({ type: 'failed', friendlyMessage: reason })
            captureWorkbenchEvent({ type: 'failed', friendlyMessage: reason })
            setPreviewOpen(true)
            const overlayTransition = previewOverlayTransition({ type: 'preview.failed' })
            if (overlayTransition?.action === 'set') setPreviewOverlayError(overlayTransition.reason, reason)
            setSending(false)
            setCoreStartupStatus('')
            void persistAppState('app.preview.failed', { status: 'building' })
            recordPreviewFailure({ error: reason })
            coreRunRef.current = undefined
            console.warn('[agent-stream] app preview failed; technical details are in Core logs')
          }
        }
        if (value.machineId === 'chat_stream' && value.encodedKey?.chatId === coreChatRef.current && value.encodedState?.lastCompletion?.outcome && value.encodedState.lastCompletion.intentId === coreIntentRef.current && value.encodedState.lastCompletion.intentId !== coreCompletedIntentRef.current) {
          const completion = value.encodedState.lastCompletion
          const completionOutcome = completion.outcome
          if (typeof completionOutcome !== 'string') {
            console.warn('[agent-stream] Core completion snapshot omitted its outcome.')
            return
          }
          if (completion.outcome === 'errored' || completion.outcome === 'cancelled' || completion.outcome === 'stopped') previewProbeGenerationRef.current += 1
          setCoreStartupStatus('')
          coreCompletedIntentRef.current = completion.intentId
          const completedRun = coreRunRef.current
          const awaitingUser = completion.outcome === 'completed' && Boolean(coreQuestionnaireRef.current || coreBlueprintRef.current)
          // The agent's own reply carries every file it wrote (<dyad-write path="src/...">). When the live file-written frames
          // were missed (a reconnect, or a page reload mid-build) that is still proof the code exists: a run that wrote files and
          // then paused at its step limit is resumable, not "nothing was built".
          const replyWroteSource = /<dyad-write\s[^>]*path="[^"]+\.(?:tsx?|jsx?|vue|svelte|html)"/i.test(coreReplyRef.current)
          // A Plan-mode run's result is its plan: keep it in the reply that is saved and shown.
          if (corePlanTextRef.current) coreReplyRef.current = withPlanText(coreReplyRef.current, corePlanTextRef.current)
          const terminalFailure = terminalCoreFailure({
            outcome: completionOutcome,
            hasBlueprint: Boolean(coreBlueprintRef.current) || Boolean(corePlanTextRef.current),
            hasSource: coreAppSourceWrittenRef.current || coreSourceEditsRef.current > 0 || replyWroteSource || Boolean(corePreviewUrlRef.current),
            awaitingUser,
            conversation: coreLastPromptRef.current?.mode === 'chat' || coreLastPromptRef.current?.mode === 'plan',
            expectedBuild: coreBuildActiveRef.current,
            appSourceWritten: coreAppSourceWrittenRef.current || coreSourceEditsRef.current > 0 || replyWroteSource,
            error: completion.error ? String(completion.error).slice(0, 500) : [...coreToolFailuresRef.current.values()].at(-1),
          })
          if (terminalFailure) previewProbeGenerationRef.current += 1
          if (completion.outcome === 'completed' && !awaitingUser && !terminalFailure) setAgentStreamPhase(corePreviewUrl ? 'ready' : 'planReady')
          // A refused file already has its own card; it is not a Core fault.
          if (terminalFailure && !attachmentRefusalText(terminalFailure.reason)) setCoreFrameError(terminalFailure.reason)
          coreBuildActiveRef.current = false
          if (completedRun) {
            if (awaitingUser) {
              setSending(false)
              persistRunEvent('run.waiting_for_user', coreQuestionnaireRef.current ? 'understand' : 'analyze', 'waiting_for_user', { reason: coreQuestionnaireRef.current ? 'questionnaire' : 'blueprint_approval' })
            } else {
              setSending(false)
              if (coreRunHeartbeatRef.current) {
                window.clearInterval(coreRunHeartbeatRef.current)
                coreRunHeartbeatRef.current = undefined
              }
              const terminalType = completion.outcome === 'cancelled' ? 'run.stopped' : terminalFailure ? 'run.failed' : 'run.worker.completed'
              const state = completion.outcome === 'cancelled' ? 'stopped' : terminalFailure ? 'failed' : 'running'
              const workerEvent = persistRunEvent(terminalType, 'verify', state, {
                chatId: coreChatRef.current,
                outcome: completion.outcome,
                error: terminalFailure?.reason ?? completion.error ?? null,
              }, completion.outcome === 'completed' && !terminalFailure)
              if (completion.outcome === 'completed' && !terminalFailure) {
                void workerEvent.then(() => {
                  coreRunCompletedRef.current = true
                  if (corePreviewUrlRef.current) return finalizeRun()
                }).catch((error) => {
                  console.warn('[builder] Could not persist Core worker completion', { code: error instanceof Error ? error.message : 'RUN_EVENT_PERSIST_FAILED' })
                  void persistRunEvent('run.failed', 'verify', 'failed', { chatId: coreChatRef.current, code: 'RUN_EVENT_PERSIST_FAILED' })
                  coreRunCompletedRef.current = false
                  if (coreRunRef.current?.id === completedRun?.id) {
                    coreRunRef.current = undefined
                    void persistAppState('app.build.incomplete', {
                      status: 'building',
                      errorCode: 'RUN_EVENT_PERSIST_FAILED',
                      errorDetail: 'Build completion could not be recorded.',
                    })
                  }
                })
              }
              if (completion.outcome === 'completed' && !terminalFailure) {
                // A Chat or Plan turn changes no code: the preview stays as it is (no reload, no restart), there is no
                // build sound, "build finished" notice or build summary, and the app's build state is left alone. A
                // Plan turn used to pass as a finished build (the starter preview counted as source), which bumped the
                // version, lit Publish and made a new store look like an existing app.
                const chatTurn = coreLastPromptRef.current?.mode === 'chat' || coreLastPromptRef.current?.mode === 'plan'
                if (!chatTurn) {
                  setPreviewOpen(true)
                  // On a phone the finished app takes the screen (the chat is one tap back); desktop shows both panes already.
                  // Only on a phone: on desktop 'store' collapses the preview pane next to the chat, so the preview that
                  // opened during the build would close the moment the build ends.
                  if (isPhone()) phoneTransition(() => setMobileView('store'), 'forward')
                  if (previewErroredMidBuildRef.current) { previewErroredMidBuildRef.current = false; void recoverCorePreview() }
                  if (!corePreviewUrlRef.current) void recoverMissedPreview()
                  else {
                    // The preview has been live during the build; show the finished app, not a mid-build error.
                    setCorePreviewError('')
                    setCoreConnectionError('')
                    setPreviewReloadKey((key) => key + 1)
                  }
                }
                const toneKey = `${coreChatRef.current ?? 'chat'}:${coreRuntimeRef.current ?? 'runtime'}`
                if (!chatTurn && completionTonePlayedForRef.current !== toneKey) {
                  completionTonePlayedForRef.current = toneKey
                  playCompletionTone()
                }
                // Tell the merchant when the tab is in the background (opt-in; once per finished turn).
                if (!chatTurn && finishNotifiedRef.current !== toneKey) {
                  finishNotifiedRef.current = toneKey
                  const doneName = coreBlueprintRef.current?.appName || ''
                  if (coreSourceEditsRef.current > 0 || coreAppSourceWrittenRef.current || corePreviewUrlRef.current) notifyBuildFinished(localStorage, getUser()?.id, doneName)
                }
                const currentTodos = coreTodosRef.current
                const remainingTodos = currentTodos && currentTodos.chatId === coreChatRef.current
                  ? currentTodos.todos.filter((todo) => todo.status !== 'completed')
                  : []
                // One rule decides what a finished turn is (lib/core/run-completion.mjs): completed needs app
                // source, a finished plan and a live preview; anything less is incomplete and resumable.
                const decision = decideRunCompletion({
                  outcome: completion.outcome,
                  awaitingUser,
                  hasBlueprint: Boolean(coreBlueprintRef.current),
                  approved: !coreBlueprintRef.current,
                  hasSource: coreAppSourceWrittenRef.current || coreSourceEditsRef.current > 0 || Boolean(corePreviewUrlRef.current),
                  previewVerified: Boolean(corePreviewUrlRef.current),
                  unfinishedTodos: remainingTodos.length,
                })
                const buildDone = decision.state === 'completed'
                // Prose after the last tool tag is the agent's own closing message; only fill in when it ended silently.
                const closingProse = coreReplyRef.current.split(/<\/(?:dyad|seltra)-[a-z-]+>|<(?:dyad|seltra)-[a-z-]+[^>]*\/>/i).pop()?.trim() ?? ''
                const agentSummarised = closingProse.length >= 200
                console.info('[builder] run completion', { state: decision.state, reason: decision.reason, unfinishedTodos: remainingTodos.length, agentSummarised })
                // The agent's last turn sometimes ends on tool calls, so the build used to finish in silence. Close it with
                // what was built (the checklist it completed) and what to do next, once per finished turn.
                if (!chatTurn && buildDone && !agentSummarised && finishSummaryRef.current !== toneKey) {
                  finishSummaryRef.current = toneKey
                  const completed = (currentTodos && currentTodos.chatId === coreChatRef.current ? currentTodos.todos : [])
                    .filter((todo) => todo.status === 'completed')
                    .map((todo) => todo.content.replace(/\s+/g, ' ').trim())
                    .filter(Boolean)
                  const appName = (coreBlueprintRef.current?.appName || activeStore?.name || '').replace(/&amp;/g, '&').trim()
                  const summary = [
                    `**${appName ? `${appName} is ready` : 'Your app is ready'}**`,
                    completed.length ? `What I built:\n${completed.slice(0, 8).map((item) => `- ${item}`).join('\n')}${completed.length > 8 ? `\n- …and ${completed.length - 8} more` : ''}` : '',
                    'Try it in the preview, tell me anything you want changed, or press **Publish** to put it live.',
                  ].filter(Boolean).join('\n\n')
                  coreReplyRef.current = `${coreReplyRef.current.trimEnd()}\n\n${summary}`
                  updateCoreAssistantMessage(coreReplyRef.current)
                }
                if (!chatTurn && !buildDone && remainingTodos.length > 0) notifyBuildNeedsAttention(localStorage, getUser()?.id, coreBlueprintRef.current?.appName || '', 'paused with work left. Send "continue" to resume.')
                setResumeProjectAvailable(remainingTodos.length > 0)
                if (!chatTurn) persistAppState(buildDone ? 'app.build.completed' : 'app.build.incomplete', {
                  status: buildDone ? 'preview_ready' : 'building',
                  name: coreBlueprintRef.current?.appName,
                  ...(!buildDone && decision.reason ? { errorDetail: decision.reason.slice(0, 200) } : {}),
                })
              }
              if (terminalFailure) {
                notifyBuildNeedsAttention(localStorage, getUser()?.id, coreBlueprintRef.current?.appName || '', 'the build stopped. Open Seltra to retry.')
                setResumeProjectAvailable(true)
                setAgentStreamPhase('error')
                dispatchWorkbench({ type: 'failed', friendlyMessage: terminalFailure.reason })
                captureWorkbenchEvent({ type: 'failed', friendlyMessage: terminalFailure.reason })
                persistAppState('app.build.failed', {
                  status: 'failed',
                  errorCode: completion.outcome === 'completed' ? 'CORE_NO_OUTPUT' : 'BUILD_FAILED',
                  errorDetail: terminalFailure.reason,
                })
              }
              if (completion.outcome === 'stopped') persistAppState('app.build.stopped', { status: 'stopped' })
              if (completion.outcome !== 'completed' || terminalFailure) {
                if (completedRun) setCoreTodoOutcomeState({ runId: completedRun.id, chatId: coreChatRef.current ?? -1, outcome: 'failed' })
                setCoreStartupStatus('')
                coreRunFinalizationRef.current = undefined
                coreRunRef.current = undefined
              }
            }
          } else {
            setSending(false)
          }
          const visibleReply = projectAssistantStreamText(unshownReply(coreReplyRef.current, coreReplyShownOffsetRef.current, coreReplyShownPrefixRef.current))
          if (process.env.NODE_ENV !== 'production') console.info('[agent-stream] completion ' + JSON.stringify({ outcome: completion.outcome, awaitingUser, questionnaire: Boolean(coreQuestionnaireRef.current), blueprint: Boolean(coreBlueprintRef.current), plan: Boolean(corePlanTextRef.current), planSaved: corePlanSavedRef.current, replyChars: visibleReply.length, conversation: Boolean(coreDashboardConversationRef.current) }))
          if (visibleReply && !awaitingUser && !corePlanSavedRef.current) void saveMessage(coreDashboardConversationRef.current, 'assistant', visibleReply, coreLastPromptRef.current?.mode)
          if (corePlanTextRef.current) corePlanSavedRef.current = true
          if (terminalFailure) {
            dispatchWorkbench({ type: 'failed', friendlyMessage: terminalFailure.reason })
            captureWorkbenchEvent({ type: 'failed', friendlyMessage: terminalFailure.reason })
            console.warn('[agent-stream] build completion failed; technical details are in Core logs')
            setAgentStreamPhase('error')
          }
          if (completion.outcome === 'cancelled') {
            if (!coreReplyRef.current.trim()) {
              const fallback = 'Build stopped. You can continue by sending another prompt.'
              updateCoreAssistantMessage(fallback)
              void saveMessage(coreDashboardConversationRef.current, 'assistant', fallback, coreLastPromptRef.current?.mode)
            }
            toast.message('Build stopped.')
          }
          if (completion.outcome === 'completed' && !terminalFailure && !awaitingUser && !coreReplyRef.current.trim()) {
            const fallback = 'Core finished this run without a response message. Check your preview or send another prompt to continue.'
            updateCoreAssistantMessage(fallback)
            void saveMessage(coreDashboardConversationRef.current, 'assistant', fallback, coreLastPromptRef.current?.mode)
          }
          if (completion.outcome === 'completed' && !terminalFailure && completion.targetAppId && coreLastPromptRef.current?.mode !== 'chat' && coreBlueprintRef.current?.chatId !== value.encodedKey?.chatId) {
            const appId = completion.targetAppId
            coreAppRef.current = appId
            void (async () => {
              try {
                const runtime = coreRuntimeRef.current
                const activeClient = coreClientRef.current
                if (!runtime || !activeClient) return
                const machine = { protocolVersion: 1, machineId: 'app_run', encodedKey: { appId } }
                const actor = await activeClient.invoke<{ actorInstanceId: string; revision: number }>('distributed-machine:subscribe', [machine], runtime)
                await activeClient.invoke('select-app-for-preview', [{ appId }], runtime)
                await activeClient.invoke('distributed-machine:dispatch', [{ ...machine, expectedActorInstanceId: actor.actorInstanceId, expectedRevision: actor.revision, messageId: crypto.randomUUID(), encodedEvent: { type: 'START', operationId: crypto.randomUUID(), startedAt: Date.now(), expectedRevision: actor.revision } }], runtime)
              } catch { console.warn('[agent-stream] preview start failed'); dispatchWorkbench({ type: 'failed', friendlyMessage: 'Something went wrong on our side. Try again.' }); captureWorkbenchEvent({ type: 'failed', friendlyMessage: 'Something went wrong on our side. Try again.' }); setAgentStreamPhase('error'); setPreviewOpen(true) }
            })()
          }
        }
      }
    }, (connected) => {
      setCoreConnected(connected)
      if (connected) streamHadConnectedRef.current = true
      if (!connected && events.isParked) {
        // Core released this idle tab's builder slot. Not an outage: no banner; it reconnects when the merchant is back.
        coreRuntimeRef.current = undefined
        setStreamDown(false)
        return
      }
      streamFailuresRef.current = connected ? 0 : streamFailuresRef.current + 1
      // A first connect that keeps failing (no capacity, no network) must say so too, not sit on "Thinking".
      setStreamDown(!connected && (streamHadConnectedRef.current || streamFailuresRef.current > 1))
      if (!connected) coreRuntimeRef.current = undefined
    }, (message) => {
      if (!message || /reconnect/i.test(message)) {
        setCoreGatewayError('')
        return
      }
      setCoreGatewayError(message)
    }, restoreWorkspaceBeforeConnect, () => {
      coreLastFrameAtRef.current = Date.now()
      setCoreWatchdog((current) => current?.status === 'stalled' ? null : current)
    })
    coreEventsRef.current = events
    events.connect()
    return () => {
      cancelled = true
      events.close()
      if (coreEventsRef.current === events) coreEventsRef.current = null
      coreRuntimeRef.current = undefined
      setCoreConnected(false)
      streamHadConnectedRef.current = false
      streamFailuresRef.current = 0
      setStreamDown(false)
    }
  }, [activeStore?.id, coreWorkspaceOpened])

  useEffect(() => {
    return () => {
      revokeAttachmentPreview(pendingAttachmentRef.current)
      coreMessageAttachmentUrlsRef.current.forEach((url) => URL.revokeObjectURL(url))
      coreMessageAttachmentUrlsRef.current = []
    }
  }, [])

  // The project card's thumbnail used to depend on a Playwright QA event that sandbox builds never
  // send, so finished apps showed an initials placeholder. Take it from the live preview instead.
  const heroSnapshotMissing = Boolean(activeStore?.id && !(activeStore.dashboardApp?.heroSnapshotUrl || activeStore.heroSnapshotUrl))
  // A build that ran while this page was open: the card picture must be taken again once it has finished.
  const heroBuildRanRef = useRef('')
  useEffect(() => { if (sending && activeStore?.id) heroBuildRanRef.current = activeStore.id }, [sending, activeStore?.id])
  const heroSnapshotUpdatedAt = activeStore?.dashboardApp?.heroSnapshotUpdatedAt ?? activeStore?.heroSnapshotUpdatedAt
  const heroAppUpdatedAt = activeStore?.dashboardApp?.updatedAt
  const heroAppVersion = activeStore?.dashboardApp?.version
  persistHeroSnapshotRef.current = (projectId: string, coreAppId: number, dataUrl: string) => {
    void apiFetch<{ url: string; updatedAt?: string }>(`/api/v5/seltra/store/${encodeURIComponent(projectId)}/hero-snapshot`, {
      method: 'POST',
      body: JSON.stringify({ snapshotUrl: dataUrl, coreAppId }),
    }).then(({ data, error }) => {
      if (error || !data?.url) return
      const heroSnapshotUpdatedAt = data.updatedAt ?? new Date().toISOString()
      const withHero = <T extends { coreAppId?: number }>(app: T) => app.coreAppId === coreAppId ? { ...app, heroSnapshotUrl: data.url, heroSnapshotUpdatedAt } : app
      setStores((current) => current.map((store) => store.id !== projectId ? store : {
        ...store,
        heroSnapshotUrl: data.url,
        heroSnapshotUpdatedAt,
        dashboardApp: store.dashboardApp ? withHero(store.dashboardApp) : store.dashboardApp,
        apps: store.apps?.map(withHero),
      }))
    }).catch(() => undefined)
  }
  useEffect(() => {
    // Both ids are fixed here, and only once this project's own app is the one on screen: the picture arrives
    // seconds later, and during a project switch the preview address can still be the previous project's.
    const projectId = activeStore?.id
    const coreAppId = coreAppRef.current
    if (!projectId || typeof coreAppId !== 'number' || previewShownFor !== projectId) return
    if (!corePreviewLoaded || !corePreviewUrl || sending || heroCaptureAttemptedRef.current === corePreviewUrl) return
    const wanted = heroCaptureNeeded({
      hasSnapshot: !heroSnapshotMissing,
      snapshotUpdatedAt: heroSnapshotUpdatedAt,
      appUpdatedAt: heroAppUpdatedAt,
      appVersion: heroAppVersion,
      builtThisSession: heroBuildRanRef.current === projectId && appBuiltRef.current.has(projectId),
    })
    if (!wanted) return
    heroCaptureAttemptedRef.current = corePreviewUrl
    let done = false
    const cancel = captureHeroAtDesktopWidth(corePreviewUrl, (dataUrl) => {
      // An empty starter page, a blank or a crashed app is not a cover: keep what is there (or none) and look again later.
      void isBlankCapture(dataUrl).then((blank) => {
        if (blank) { heroCaptureAttemptedRef.current = ''; return }
        done = true
        if (heroBuildRanRef.current === projectId) heroBuildRanRef.current = ''
        persistHeroSnapshotRef.current(projectId, coreAppId, dataUrl)
      })
    })
    return () => {
      cancel()
      // Interrupted before the picture arrived (another turn started): let the next settled preview try again.
      if (!done) heroCaptureAttemptedRef.current = ''
    }
  }, [activeStore?.id, previewShownFor, corePreviewLoaded, corePreviewUrl, sending, heroSnapshotMissing, heroSnapshotUpdatedAt, heroAppUpdatedAt, heroAppVersion])

  const clearPendingAttachment = useCallback(() => {
    setPendingAttachment((current) => {
      revokeAttachmentPreview(current)
      return null
    })
  }, [])

  useEffect(() => { if (sending) setSidebarOpen(false) }, [sending])
  // Reveal the restored thread in one go: once messages are in (or after a failsafe), drop the skeleton and
  // land on the latest message.
  useEffect(() => {
    if (!workbenchRestoring) return
    const failsafe = window.setTimeout(() => setWorkbenchRestoring(false), 9000)
    let reveal: number | undefined
    if (msgs.length > 0) reveal = window.setTimeout(() => setWorkbenchRestoring(false), 450)
    return () => { window.clearTimeout(failsafe); if (reveal) window.clearTimeout(reveal) }
  }, [workbenchRestoring, msgs.length])
  useEffect(() => {
    if (workbenchRestoring) return
    const frame = window.requestAnimationFrame(() => { const viewport = scrollRef.current; if (viewport) viewport.scrollTop = viewport.scrollHeight })
    return () => window.cancelAnimationFrame(frame)
  }, [workbenchRestoring])
  // Once per finished build: soft chime (and a desktop notification if the tab is in the background),
  // only for merchants who opted in. Declared here, above the component's early returns, so the hook
  // count is the same on every render.
  const finishNotifiedRef = useRef('')
  useEffect(() => {
    if (agentStreamPhase !== 'ready' || sending || !workflowRunId || !corePreviewLoaded || !corePreviewUrl) return
    if (finishNotifiedRef.current === workflowRunId) return
    finishNotifiedRef.current = workflowRunId
    notifyBuildFinished(localStorage, user?.id, (workflowBlueprint ?? coreBlueprint)?.appName ?? '')
  }, [agentStreamPhase, sending, workflowRunId, corePreviewLoaded, corePreviewUrl, user?.id, workflowBlueprint, coreBlueprint])

  useEffect(() => {
    if (activityPhase === 'idle') {
      setActivityTick(0)
      return
    }
    setActivityTick(0)
  }, [activityPhase])

  useEffect(() => {
    if (activityPhase === 'idle') return
    if (!activityStage) return

    const timeout = window.setTimeout(
      () => setActivityTick((tick) => tick + 1),
      getActivityStageDuration(activityStage, activityPhase as ActivityPhase),
    )

    return () => window.clearTimeout(timeout)
  }, [activityPhase, activityTick, activityStage])

  const scrollRef = useRef<HTMLDivElement>(null)
  const shouldFollowStreamRef = useRef(true)
  const savedSaidRef = useRef('')
  const lastChatTopRef = useRef(0)

  const runPlanner = useCallback(async (prompt: string, signal?: AbortSignal): Promise<PlannerResult | null> => {
    const lower = prompt.toLowerCase()
    const product = /coffee|tea|drink|beverage/.test(lower) ? 'drinks'
      : /clothing|fashion|shirt|dress|apparel/.test(lower) ? 'clothing'
        : /skin|beauty|cosmetic|soap/.test(lower) ? 'beauty products'
          : /food|bakery|cake|restaurant/.test(lower) ? 'food'
            : /jewel|accessor/.test(lower) ? 'accessories' : 'products'
    const fallback: PlannerResult = {
      readyToBuild: false,
      questions: [{ id: 'launch_focus', question: `Who are the main customers for your ${product}, and what design style should the store use?`, why: 'This helps shape the storefront and product presentation around the right audience.', options: ['Everyday shoppers', 'Premium buyers', 'Gift shoppers'] }],
      inferredSummary: '',
    }
    try {
      const { data, aborted } = await apiFetch<PlannerResult>('/api/v5/seltra/store/plan', {
        method: 'POST', body: JSON.stringify({ prompt }), signal,
      })
      if (aborted || signal?.aborted) return null
      if (!data || data.readyToBuild || !Array.isArray(data.questions) || data.questions.length === 0) return fallback
      return data
    } catch {
      return fallback
    }
  }, [])

  useEffect(() => {
    if (!getToken()) { router.replace('/auth'); return }

    const u = getUser() as UserRecord | null
    let resolvedUser: typeof user = null
    if (u) {
      const m = u.user_metadata ?? {}
      resolvedUser = {
        id: u.id, email: u.email,
        name: m.full_name || m.name || u.name || u.email?.split('@')[0] || '',
        joinedAt: u.created_at || u.createdAt,
        plan: (u.plan === 'premium' ? 'premium' : 'free') as 'free' | 'premium',
      }
      setUser(resolvedUser)
    }

    const init = async () => {
      const profileResult = await fetchSeltraAuthMe<{ user?: { merchantProfile?: typeof merchantProfile; dismissedAnnouncements?: string[]; preferences?: Record<string, unknown> } & Partial<UserRecord> }>()
      setAnnouncementVisible(Boolean(profileResult.data.user && !profileResult.data.user.dismissedAnnouncements?.includes(CURRENT_ANNOUNCEMENT_VERSION)))
      if (profileResult.data.user?.merchantProfile) setMerchantProfile(profileResult.data.user.merchantProfile)
      const profileUser = profileResult.data.user
      if (profileUser) {
        const metadata = profileUser.user_metadata ?? {}
        setUser({
          id: profileUser.id || resolvedUser?.id,
          email: profileUser.email || resolvedUser?.email || '',
          name: metadata.full_name || metadata.name || profileUser.name || resolvedUser?.name || profileUser.email?.split('@')[0] || '',
          joinedAt: profileUser.created_at || profileUser.createdAt || resolvedUser?.joinedAt,
          plan: profileUser.plan ? (profileUser.plan === 'premium' ? 'premium' : 'free') : resolvedUser?.plan || 'free',
          preferences: profileUser.preferences,
        })
      }
      const pending = await takePendingBuild().catch(() => null)
      const legacyPending = sessionStorage.getItem('seltra:pending_prompt')
      if (legacyPending) sessionStorage.removeItem('seltra:pending_prompt')
      const routeParams = new URLSearchParams(window.location.search)
      const routePrompt = routeParams.get('prompt') || ''
      const routeMode = routeParams.get('mode') === 'plan' || routeParams.get('mode') === 'chat' ? routeParams.get('mode') as 'plan' | 'chat' : 'build'
      const routeOption = routeParams.get('figma') === '1' ? 'figma' as const : undefined
      const routeAutoStart = routeParams.get('autostart') === '1'
      // Paint the project cards from the cache straight away, and fetch the list and the conversations
      // in parallel (they used to load one after the other).
      const storesCacheKey = cacheKey('stores', profileUser?.id || resolvedUser?.id)
      const cachedStores = readCache<StoreData[]>(storesCacheKey, STORE_LIST_TTL_MS)
      if (cachedStores && Array.isArray(cachedStores.value)) { setStores(cachedStores.value); setStoresLoading(false) }
      const storeListPromise = cachedStores?.fresh && cachedStores.value.length > 0 && !pending && !legacyPending && !routePrompt ? null : fetchStoreList()
      await loadConversations()
      let preferredStore: StoreData | null = null
      try {
        const persistedStore = localStorage.getItem('seltra:active_store')
        preferredStore = persistedStore ? JSON.parse(persistedStore) as StoreData : null
      } catch {
        preferredStore = null
      }
      if (!cachedStores) setStoresLoading(true)
      const { data } = storeListPromise ? await storeListPromise : { data: cachedStores?.value ?? null }
      if (storeListPromise && Array.isArray(data)) writeCache(storesCacheKey, data)
      const fromApi = Array.isArray(data) ? data : []
      const showPreviewStores = DEV_PREVIEW && fromApi.length === 0 && new URLSearchParams(window.location.search).get('preview') === 'stores'
      const existing = showPreviewStores ? DEV_PREVIEW_STORES : fromApi
      if (Array.isArray(data)) setStores(existing)
      setStoresLoading(false)

      if (existing.length > 0) {
        // A link from an email (e.g. a new order) names its store: open that one when the merchant owns it.
        const routeStoreId = routeParams.get('store')
        const routeStore = routeStoreId ? existing.find((store) => store.id === routeStoreId || store.slug === routeStoreId) : undefined
        if (routeStore) preferredStore = routeStore
        const current = preferredStore && existing.find((store) => store.id === preferredStore?.id || store.slug === preferredStore?.slug)
        const selected = current ?? existing[0]
        if (!pending && !legacyPending && !routePrompt && (current || !preferredStore)) {
          storeContext.setActiveStore(selected)
        }
        if (pending) {
          setCoreWorkspaceOpened(true)
          setProjectSessionActive(true)
          storeContext.setActiveStore(selected);
          (window as Window & { __seltraBuilderFiles?: File[] }).__seltraBuilderFiles = pending.files
          await openCoreBuilder({ prompt: pending.prompt, mode: pending.mode, option: pending.figma ? 'figma' : undefined, autoSubmit: !pending.figma, storeOverride: selected })
        } else if (legacyPending) {
          setCoreWorkspaceOpened(true)
          setProjectSessionActive(true)
          storeContext.setActiveStore(selected)
          await openCoreBuilder({ prompt: legacyPending, mode: builderMode, autoSubmit: true, storeOverride: selected })
        } else if (routePrompt) {
          setCoreWorkspaceOpened(true)
          setProjectSessionActive(true)
          storeContext.setActiveStore(selected)
          await openCoreBuilder({ prompt: routePrompt, mode: routeMode, option: routeOption, autoSubmit: routeAutoStart, storeOverride: selected })
        }
      } else if (pending) {
        storeContext.setActiveStore(null);
        (window as Window & { __seltraBuilderFiles?: File[] }).__seltraBuilderFiles = pending.files
        await openCoreBuilder({ prompt: pending.prompt, mode: pending.mode, option: pending.figma ? 'figma' : undefined, autoSubmit: !pending.figma })
      } else if (legacyPending) {
        storeContext.setActiveStore(null)
        await openCoreBuilder({ prompt: legacyPending, mode: builderMode, autoSubmit: true })
      } else if (routePrompt) {
        storeContext.setActiveStore(null)
        await openCoreBuilder({ prompt: routePrompt, mode: routeMode, option: routeOption, autoSubmit: routeAutoStart })
      } else {
        storeContext.setActiveStore(null)
      }
      if (routeParams.has('prompt')) router.replace('/dashboard', { scroll: false })
      else if (routeParams.has('store') || routeParams.has('section')) {
        routeParams.delete('store')
        routeParams.delete('section')
        const rest = routeParams.toString()
        window.history.replaceState(null, '', `${window.location.pathname}${rest ? `?${rest}` : ''}`)
      }
    }

    void init()
  }, [router]) // eslint-disable-line react-hooks/exhaustive-deps

  const runEventStream = useRunEventStream({
    runId: workflowRunId,
    sending,
    fetchSnapshot: async (runId) => (await apiFetch<{ events?: PersistedRunEvent[] }>(`/api/v5/runs/${encodeURIComponent(runId)}/snapshot`, { cache: 'no-store' })).data?.events ?? [],
    connect: async (runId, lastSeq, signal) => {
      const headers = new Headers({ Accept: 'text/event-stream', 'Cache-Control': 'no-cache' })
      const token = getToken()
      if (token) headers.set('Authorization', `Bearer ${token}`)
      if (lastSeq) headers.set('Last-Event-ID', String(lastSeq))
      return fetchWithSeltraAuth(`/api/v5/runs/${encodeURIComponent(runId)}/events`, { headers, signal, cache: 'no-store' })
    },
    onEvent: (event) => {
      if (event.type === 'preview_state' && event.payload.state === 'ready' && previewOpenedForRunRef.current !== event.runId) {
        previewOpenedForRunRef.current = event.runId
        if (!isQuietTurn()) setPreviewOpen(true)
      }
    },
  })
  runEventStreamRef.current = runEventStream
  // A chat has no app to preview or publish.
  const conversationProject = Boolean(activeStore && isConversationOnly(activeStore))
  // The preview must open on its own when a build produces one. Opening hung on a single run event; if that event was
  // missed or came before the sandbox gave a URL, the pane stayed shut until a refresh. A build in progress now opens
  // the pane as soon as any path supplies a live preview URL, once per build.
  useEffect(() => {
    if (!buildAwaitingPreviewRef.current || conversationProject) return
    if (!corePreviewUrl || corePreviewUrl === 'about:blank#seltra-replay') return
    buildAwaitingPreviewRef.current = false
    setPreviewOpen(true)
  }, [corePreviewUrl, conversationProject, sending])
  const workflowEvents = runEventStream.events
  const workflowEventCount = workflowEvents.length
  const workflowLastSeq = workflowEvents.at(-1)?.seq
  const activeRunProjectId = storeIdOf(activeStore)

  useEffect(() => {
    const viewport = scrollRef.current
    if (!viewport) return
    if (shouldFollowStreamRef.current) viewport.scrollTo({ top: viewport.scrollHeight, behavior: 'auto' })
    else setHasNewActivity(true)
  }, [msgs, workflowEventCount, workflowLastSeq])

  useEffect(() => {
    let cancelled = false
    let inFlight = false
    type CreditsData = { used: number; limit: number; balance: number; held?: number; left?: number; resetsAt: string; period?: 'day' | 'month'; monthlyCap?: number; monthlyRemaining?: number; estimates?: { firstBuild: number; edit: number } }
    const key = cacheKey('credits', user?.id)
    const loadCredits = async () => {
      if (cancelled || inFlight || sending || buildId) return
      inFlight = true
      let data: CreditsData | null = null
      try {
        data = (await dedupe('credits', () => apiFetch<CreditsData>('/api/v5/builder/credits', { cache: 'no-store' }))).data ?? null
      } finally { inFlight = false }
      if (cancelled || !data) return
      writeCache(key, data)
      setCredits((current) => current?.balance === data.balance && current.held === data.held && current.used === data.used && current.limit === data.limit && current.resetsAt === data.resetsAt ? current : data)
    }
    // The cached figure only paints at once. It is always checked again: it can have been taken in the middle of a
    // build, while credits were set aside, and would otherwise be shown as the balance after it.
    const cached = readCache<CreditsData>(key, CREDITS_TTL_MS)
    if (cached) setCredits((current) => current ?? cached.value)
    void loadCredits()
    return () => { cancelled = true }
  }, [sending, buildId, user?.id])
  // A run settles after its stream ends. Until nothing is set aside, look again.
  const creditsHeld = Boolean(credits?.held)
  useEffect(() => {
    if (!creditsHeld) return
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return
      void apiFetch<NonNullable<typeof credits>>('/api/v5/builder/credits', { cache: 'no-store' }).then((fresh) => {
        if (!fresh.data) return
        setCredits(fresh.data)
        writeCache(cacheKey('credits', user?.id), fresh.data)
      })
    }, 15_000)
    return () => window.clearInterval(timer)
  }, [creditsHeld, user?.id])

  useEffect(() => {
    if (!coreWorkspaceOpened) return
    const projectId = activeRunProjectId
    if (coreRunProjectRef.current !== projectId) {
      coreRunProjectRef.current = projectId
      // While a prompt from this page is being sent its run record may not exist yet; resetting here
      // would blank the live status line a few seconds after the user pressed send.
      if (localRunProjectRef.current?.projectId !== projectId && !sendingRef.current) {
        coreRunRef.current = undefined
        coreTodoProgressRef.current = undefined
        setCoreTodoOutcomeState(null)
        setWorkflowRunId('')
        setSending(false)
        if (coreRunHeartbeatRef.current) {
          window.clearInterval(coreRunHeartbeatRef.current)
          coreRunHeartbeatRef.current = undefined
        }
      }
    }
    if (!projectId) return
    // A saved Core app/chat means the conversation should be restored. It does
    // not mean the last build failed or needs a resume action.
    setResumeProjectAvailable(false)
    let cancelled = false
    void apiFetch<{ id: string; state: string; events?: PersistedRunEvent[] }>(`/api/v5/projects/${encodeURIComponent(projectId)}/active-run`).then(({ data }) => {
      if (cancelled) return
      // A prompt sent from this page is already driving the run. This lookup started before it and
      // describes an older state, so it must not reset the live run (that blanked the status line).
      if (sendingRef.current) return
      const localRun = localRunProjectRef.current
      if (localRun?.projectId === projectId && (!data?.id || data.id !== localRun.runId)) return
      if (!data?.id) {
        coreRunRef.current = undefined
        setWorkflowRunId('')
        setSending(false)
        setResumeProjectAvailable(false)
        return
      }
      coreRunRef.current = { id: data.id, idempotencyKey: '', startedAt: Date.now() }
      flushPendingBrowserQaRef.current()
      setWorkflowRunId(data.id)
      const eventOutcome = runTodoOutcome(data.events)
      // A non-terminal run that has gone silent has no live worker (for example the stack was
      // restarted near the end of a build). Restore it as interrupted instead of "Working".
      const silentRun = isRunSilent(data.state, data.events)
      if (silentRun || data.state === 'stopped' || data.state === 'interrupted' || data.state === 'paused_no_credits' || data.state === 'failed') {
        // The gateway records the end of every agent turn on the run, so a run whose worker finished but whose
        // final events the browser never saved (a reload at the wrong moment) is a finished build, not a stopped one.
        const workerFinished = silentRun && data.state === 'running' && Boolean(latestTurnFinishedAt(data.events))
        setCoreTodoOutcomeState({ runId: data.id, chatId: coreChatRef.current ?? -1, outcome: eventOutcome ?? (workerFinished ? 'ready' : 'failed') })
        setSending(false)
        setCoreStartupStatus('')
        if (data.state === 'failed' && data.events?.some((event) => event.type === 'run.failed')) {
          const message = attachmentRefusalText(data.events?.findLast((event) => event.type === 'run.failed')?.payload) ?? 'Seltra could not complete this request. Review the run details and retry to continue.'
          dispatchWorkbench({ type: 'failed', friendlyMessage: message })
          captureWorkbenchEvent({ type: 'failed', friendlyMessage: message })
          setAgentStreamPhase('error')
        }
        const todoSnapshot = latestRunTodoSnapshot(data.events)
        if (todoSnapshot) {
          const restored = { chatId: todoSnapshot.chatId ?? coreChatRef.current ?? -1, todos: todoSnapshot.todos }
          coreTodosRef.current = restored
          setCoreTodos(restored)
        }
        setResumeProjectAvailable(true)
      } else if (data.state === 'completed') {
        setCoreTodoOutcomeState({ runId: data.id, chatId: coreChatRef.current ?? -1, outcome: eventOutcome ?? 'ready' })
        // The latest run finished, so an error left on screen by an earlier failed run no longer applies.
        dispatchWorkbench({ type: 'recovered' })
        setAgentStreamPhase((phase) => phase === 'error' ? 'idle' : phase)
        coreRunRef.current = undefined
        setSending(false)
        setCoreStartupStatus('')
        const todoSnapshot = latestRunTodoSnapshot(data.events)
        if (todoSnapshot) {
          const restored = { chatId: todoSnapshot.chatId ?? coreChatRef.current ?? -1, todos: todoSnapshot.todos }
          coreTodosRef.current = restored
          setCoreTodos(restored)
        }
        const hasUnfinishedTodos = hasUnfinishedRunTodos(data.events) ?? Boolean(coreTodosRef.current?.chatId === coreChatRef.current && coreTodosRef.current?.todos.some((todo) => todo.status !== 'completed'))
        setResumeProjectAvailable(Boolean(hasUnfinishedTodos))
      } else if (data.state === 'waiting_for_user') {
        setCoreTodoOutcomeState({ runId: data.id, chatId: coreChatRef.current ?? -1, outcome: 'running' })
        setSending(false)
        setResumeProjectAvailable(false)
      } else {
        setCoreTodoOutcomeState({ runId: data.id, chatId: coreChatRef.current ?? -1, outcome: 'running' })
        setSending(true)
        // Reattaching the dashboard is not proof that a Core worker is alive.
        // Do not renew its lease here; otherwise a dead stream looks active
        // forever and the interrupted run can never be resumed.
        setCoreStartupStatus('')
      }
    })
    return () => {
      cancelled = true
      if (coreRunHeartbeatRef.current) {
        window.clearInterval(coreRunHeartbeatRef.current)
        coreRunHeartbeatRef.current = undefined
      }
    }
  }, [activeRunProjectId, coreWorkspaceOpened])

  useEffect(() => {
    if (!sending || !coreRunRef.current?.id) return
    let cancelled = false
    let checking = false
    const runId = coreRunRef.current.id
    // Sending a new message turns `sending` on while coreRunRef can still name the previous run until the
    // new one is created. A run that had already ended before this watch began is that previous run: its
    // failure belongs to an earlier message, so it must not show a failure card or a "build failed" toast.
    const watchStartedAt = Date.now()
    const endedBeforeWatch = (events?: PersistedRunEvent[]) => {
      const end = events?.findLast((event) => ['run.failed', 'run.stopped', 'run.cancelled', 'run.interrupted'].includes(event.type))
      const endedAt = end ? Date.parse(end.ts) : NaN
      return Number.isFinite(endedAt) && endedAt < watchStartedAt - 5_000
    }
    const inspectRun = async () => {
      if (cancelled || checking) return
      checking = true
      try {
        const { data, error } = await apiFetch<{ state?: string; error?: { reason?: string; code?: string }; events?: PersistedRunEvent[] }>(`/api/v5/runs/${encodeURIComponent(runId)}/snapshot`)
        if (cancelled) return
        if (error) {
          if (/\b403\b|do not have access/i.test(error)) {
            coreRunRef.current = undefined
            setSending(false)
            setResumeProjectAvailable(true)
          }
          return
        }
        if (!data?.state) return
        if (['interrupted', 'failed', 'stopped'].includes(data.state) && endedBeforeWatch(data.events)) return
        if (['interrupted', 'failed', 'stopped', 'paused_no_credits'].includes(data.state)) {
          if (coreRunHeartbeatRef.current) window.clearInterval(coreRunHeartbeatRef.current)
          coreRunHeartbeatRef.current = undefined
          setSending(false)
          setCoreStartupStatus('')
          if (data.state === 'failed' && data.events?.some((event) => event.type === 'run.failed')) {
            const message = attachmentRefusalText(data.events?.findLast((event) => event.type === 'run.failed')?.payload) ?? 'Seltra could not complete this request. Review the run details and retry to continue.'
            dispatchWorkbench({ type: 'failed', friendlyMessage: message })
            captureWorkbenchEvent({ type: 'failed', friendlyMessage: message })
            setAgentStreamPhase('error')
          }
          setCoreTodoOutcomeState({ runId, chatId: coreChatRef.current ?? -1, outcome: runTodoOutcome(data.events) ?? 'failed' })
          const todoSnapshot = latestRunTodoSnapshot(data.events)
          if (todoSnapshot) {
            const restored = { chatId: todoSnapshot.chatId ?? coreChatRef.current ?? -1, todos: todoSnapshot.todos }
            coreTodosRef.current = restored
            setCoreTodos(restored)
          }
          setResumeProjectAvailable(true)
          const refusedFile = data.state === 'failed' && attachmentRefusalText(data.events?.findLast((event) => event.type === 'run.failed')?.payload)
          if (data.state !== 'interrupted' && !refusedFile) {
            toast.error(data.state === 'paused_no_credits'
              ? 'The build paused when credits ran out. Send another prompt when you’re ready to continue.'
              : `The build ${data.state}. Send another prompt when you’re ready to continue.`)
          }
        } else if (data.state === 'completed') {
          if (coreRunHeartbeatRef.current) window.clearInterval(coreRunHeartbeatRef.current)
          coreRunHeartbeatRef.current = undefined
          coreRunRef.current = undefined
          setSending(false)
          setCoreStartupStatus('')
          setCoreTodoOutcomeState({ runId, chatId: coreChatRef.current ?? -1, outcome: runTodoOutcome(data.events) ?? 'ready' })
          const todoSnapshot = latestRunTodoSnapshot(data.events)
          if (todoSnapshot) {
            const restored = { chatId: todoSnapshot.chatId ?? coreChatRef.current ?? -1, todos: todoSnapshot.todos }
            coreTodosRef.current = restored
            setCoreTodos(restored)
          }
          const hasUnfinishedTodos = hasUnfinishedRunTodos(data.events) ?? Boolean(coreTodosRef.current?.chatId === coreChatRef.current && coreTodosRef.current?.todos.some((todo) => todo.status !== 'completed'))
          setResumeProjectAvailable(Boolean(hasUnfinishedTodos))
        } else if (data.state === 'running' || data.state === 'queued') {
          // After a reload or a dropped connection the stream that would end this run may be gone. The gateway records
          // the end of the agent's turn on the run (even with no browser attached), so a turn that ended a while ago is
          // a finished build; a run that has written nothing for minutes has no live worker. Neither should keep the
          // merchant on "Thinking" until the 15-minute reaper.
          // Only the latest turn counts: a follow-up message on the same run must not be ended by the previous turn's completion.
          const finishedAt = latestTurnFinishedAt(data.events)
          const workerFinished = Boolean(finishedAt && Date.now() - Date.parse(finishedAt) > 20_000)
          if (workerFinished || isRunSilent(data.state, data.events)) {
            if (coreRunHeartbeatRef.current) window.clearInterval(coreRunHeartbeatRef.current)
            coreRunHeartbeatRef.current = undefined
            coreRunRef.current = undefined
            setSending(false)
            setCoreStartupStatus('')
            setCoreTodoOutcomeState({ runId, chatId: coreChatRef.current ?? -1, outcome: runTodoOutcome(data.events) ?? (workerFinished ? 'ready' : 'failed') })
            setResumeProjectAvailable(!workerFinished || Boolean(hasUnfinishedRunTodos(data.events)))
          }
        }
      } finally {
        checking = false
      }
    }
    void inspectRun()
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void inspectRun()
    }, 60000)
    return () => { cancelled = true; window.clearInterval(timer) }
  }, [sending, coreRunRef.current?.id])

  // The store list is loaded once per login and cached. It is refetched only when something changed it
  // (a finished build, a delete, the Refresh button) or when the cached copy is older than its TTL.
  // It is NOT refetched on window focus or tab switches; that polling was loading the free-tier DB.
  // Keep a text-only copy of the thread so reopening a project paints it instantly.
  useEffect(() => {
    const projectId = activeStore?.id
    if (!projectId || sending || workbenchRestoring || !msgs.length) return
    const plain = msgs
      .filter((message): message is typeof message & { role: 'user' | 'assistant' } => (message.role === 'user' || message.role === 'assistant') && Boolean(message.content?.trim()))
      .slice(-40)
      // Each photo tag carries its whole ~800 character brief, so ten photos are about 9.6k characters and a plain cut at 8000
      // dropped the last two tiles when a chat was reopened. Keep the first part of each brief (enough for the caption) so every tile fits.
      // File bodies and raw model reasoning are what make a long build message huge; the reopened thread only needs the tags and the prose.
      .map((message) => ({ role: message.role, content: message.content.replace(/(<dyad-write\b[^>]*>)[\s\S]*?(<\/dyad-write>)/g, '$1$2').replace(/<think>[\s\S]*?(<\/think>|$)/g, '').replace(/(<dyad-image-generation prompt=")([^"]*)(")/g, (_all, open: string, prompt: string, close: string) => open + prompt.slice(0, 140).replace(/&[a-z]*$/, '') + close).slice(0, 48000), createdAt: message.createdAt, ...(message.mode ? { mode: message.mode } : {}) }))
    if (plain.length) writeCache(cacheKey(`thread:${projectId}`, user?.id), plain)
    // The same copy per conversation, so a conversation reopened from Recents paints at once in this browser.
    if (plain.length && convId) {
      writeCache(cacheKey(`conv:${convId}`, user?.id), plain)
      rememberConversationStore(convId, projectId)
    }
  }, [msgs, sending, workbenchRestoring, activeStore?.id, user?.id, convId])
  const userIdRef = useRef<string | undefined>(undefined)
  userIdRef.current = user?.id
  const wasSendingRef = useRef(false)
  const loadStores = useCallback(async () => {
    const { data } = await fetchStoreList()
    if (Array.isArray(data)) {
      setStores(data)
      writeCache(cacheKey('stores', userIdRef.current), data)
      // The open project is a separate copy. The Backend renames a project's address to its brand once the blueprint
      // has one, so keep the copy's address and name in step; otherwise Publish shows the old placeholder address.
      const open = activeStoreRef.current
      const fresh = open?.id ? data.find((item) => item.id === open.id) : undefined
      // It also lacks the app record when the project was opened before its first build, which left Publish with no app
      // to ask about ("Checking status…" until a reload).
      const appMissing = Boolean(open && fresh?.apps?.length && !open.apps?.length && !open.dashboardApp)
      if (open && fresh && (fresh.slug !== open.slug || fresh.name !== open.name || appMissing)) storeContext.setActiveStore({ ...open, slug: fresh.slug, name: fresh.name, ...(appMissing ? { apps: fresh.apps } : {}) })
    }
    setStoresLoading(false)
  }, [])

  useEffect(() => {
    if (!getToken() || sending) return
    // A build that just finished changed the project (preview, thumbnail), so refresh once.
    const justFinished = wasSendingRef.current
    wasSendingRef.current = false
    const cached = readCache<StoreData[]>(cacheKey('stores', user?.id), STORE_LIST_TTL_MS)
    // An empty list is never trusted as fresh: a project may have been created since it was cached.
    if (cached?.fresh && cached.value.length > 0 && !justFinished) return
    void loadStores()
  }, [loadStores, sending, user?.id])
  // The cache always mirrors the list on screen (creates, deletes and finished builds all update it).
  useEffect(() => {
    if (storesLoading || !user?.id) return
    writeCache(cacheKey('stores', user.id), stores, { keepAge: true })
  }, [stores, storesLoading, user?.id])
  useEffect(() => { if (sending) wasSendingRef.current = true }, [sending])

  const dismissAnnouncement = useCallback(() => {
    setAnnouncementVisible(false)
    void apiFetch('/api/v5/auth/preferences/onboarding', {
      method: 'PATCH',
      body: JSON.stringify({ dismissedAnnouncementVersion: CURRENT_ANNOUNCEMENT_VERSION }),
    })
  }, [])

  const loadConversations = async () => {
    const { data } = await dedupe('conversations', () => apiFetch<Conversation[]>('/api/v5/conversations?order=updated_at:desc'))
    setConversations(data ?? [])
  }

  // Opening a conversation opens the store it belongs to. This browser's copy paints at once; the database copy
  // (the lasting record, also for other devices) replaces it when it arrives, unless this browser holds more of it.
  const loadConversationMessages = async (conversation: Conversation) => {
    const storeId = conversationStoreId(conversation)
    const store = storeId ? stores.find((candidate) => candidate.id === storeId) : undefined
    if (store && store.id !== activeStore?.id) openStoreProject(store, { conversationId: conversation.id })
    // A saved chat reopens as a chat, so the next message is a conversation, not a build.
    if (store && isConversationOnly(store)) setBuilderMode('chat')
    const cached = readCache<Msg[]>(cacheKey(`conv:${conversation.id}`, user?.id), Number.MAX_SAFE_INTEGER)?.value
    setConvId(conversation.id)
    coreDashboardConversationRef.current = conversation.id
    if (Array.isArray(cached) && cached.length) setMsgs(cached)
    setProjectSessionActive(true)
    setTab('home')
    const { data, error } = await apiFetch<MessageRecord[]>(
      `/api/v5/conversations/${encodeURIComponent(conversation.id)}/messages?order=created_at:asc`
    )
    if (error) { if (!cached?.length) toast.error(error); return }
    if (coreDashboardConversationRef.current !== conversation.id) return
    setMsgs((current) => preferThread(current.filter((message): message is Msg & { role: 'user' | 'assistant' } => message.role === 'user' || message.role === 'assistant'), threadFromRecords(data)))
  }

  // beginBuild now accepts an optional plannerAnswersSnapshot so structured
  // planner answers (fulfillment mode, delivery tiers, variants, etc.) reach the backend
  // as real fields on CreateStoreDto.plannerAnswers, not just folded into prose.
  const workAbortRef = useRef<AbortController | null>(null)
  const stoppedRef = useRef(false)
  const buildRequestRef = useRef<{ prompt: string; conversationId?: string; answers?: Record<string, string> } | null>(null)
  const armWork = useCallback(() => {
    workAbortRef.current?.abort()
    stoppedRef.current = false
    const controller = new AbortController()
    workAbortRef.current = controller
    return controller.signal
  }, [])
  const stopGeneration = useCallback(() => {
    stoppedRef.current = true
    workAbortRef.current?.abort()
    workAbortRef.current = null
    const runtime = coreRuntimeRef.current
    const client = coreClientRef.current
    const chatId = coreChatRef.current
    const run = coreRunRef.current
    if (runtime && client && chatId) {
      void client.invoke<{ actorInstanceId: string; revision: number; stopPolicyVersion?: number }>('distributed-machine:subscribe', [{ protocolVersion: 1, machineId: 'chat_stream', encodedKey: { chatId } }], runtime).then((actor) =>
        client.invoke('distributed-machine:dispatch', [{
          protocolVersion: 1,
          machineId: 'chat_stream',
          encodedKey: { chatId },
          expectedActorInstanceId: actor.actorInstanceId,
          expectedRevision: actor.revision,
          messageId: crypto.randomUUID(),
          encodedEvent: { type: 'cancel-active', stopId: crypto.randomUUID(), observedStopPolicyVersion: actor.stopPolicyVersion ?? 0 },
        }], runtime),
      ).catch(() => { console.warn('[agent-stream] stop request failed'); toast.error('Seltra could not stop the current run. Try again.') })
    }
    if (run) {
      void apiFetch<{ id: string }>(`/api/v5/runs/${encodeURIComponent(run.id)}/stop`, { method: 'POST' })
      coreRunRef.current = undefined
    }
    if (coreRunHeartbeatRef.current) {
      window.clearInterval(coreRunHeartbeatRef.current)
      coreRunHeartbeatRef.current = undefined
    }
    setSending(false)
    setBuildId(null)
    setBuildProgress(null)
    setBuildLaunchStarted(false)
    setBuildConversationId(undefined)
    setMsgs((prev) => {
      const next = [...prev]
      const last = next[next.length - 1]
      if (last?.role === 'assistant' && !last.content.trim()) next.pop()
      next.push({ role: 'stopped', content: 'Stopped' })
      return next
    })
  }, [])

  // beginBuild now accepts an optional plannerAnswersSnapshot so structured
  // planner answers (fulfillment mode, delivery tiers, variants, etc.) reach the backend
  // as real fields on CreateStoreDto.plannerAnswers, not just folded into prose.
  const beginBuild = useCallback(async (prompt: string, conversationId?: string, plannerAnswersSnapshot?: Record<string, string>, signal?: AbortSignal) => {
    buildRequestRef.current = { prompt, conversationId, answers: plannerAnswersSnapshot }
    setBuildProgress(null)
    setBuildId(null)
    setBuildConversationId(conversationId)
    const { data, error, aborted } = await apiFetch<{ buildId: string }>('/api/v5/seltra/store/build', {
      method: 'POST',
      body: JSON.stringify({
        name: prompt.slice(0, 48),
        prompt,
        plannerAnswers: plannerAnswersSnapshot ? {
          fulfillment_mode: plannerAnswersSnapshot['fulfillment_mode'],
          contact_number: plannerAnswersSnapshot['contact_number'],
          delivery_tiers: plannerAnswersSnapshot['delivery_tiers'],
          product_variants: plannerAnswersSnapshot['product_variants'],
        } : undefined,
      }),
      signal,
    })
    if (aborted || signal?.aborted || stoppedRef.current) {
      setSending(false)
      return
    }
    if (error || !data?.buildId) {
      setSending(false)
      setBuildId(null)
      setBuildLaunchStarted(false)
      setBuildProgress({
        phase: 'error',
        cardTitle: 'Application build failed',
        previewLabel: 'Build failed',
        images: [],
        galleryTitle: '',
        detail: error || 'Could not start the build.',
      })
      return
    }
    setBuildId(data.buildId)
  }, [])

  const deleteConversation = async (conversationId: string) => {
    const conversation = conversations.find((item) => item.id === conversationId)
    const owningId = conversation ? conversationStoreId(conversation) : undefined
    const { error } = await apiFetch<{ success: boolean }>(`/api/v5/conversations/${encodeURIComponent(conversationId)}`, { method: 'DELETE' })
    if (error) { toast.error(error); return }
    // A chat's project exists only to hold the chat. Deleting the chat removes it (and its sandbox) too, so nothing is left behind.
    const owning = owningId ? stores.find((store) => store.id === owningId) : undefined
    if (owning && isConversationOnly(owning)) {
      void apiFetch(`/api/v5/seltra/store/${encodeURIComponent(owning.id ?? owning.slug)}`, { method: 'DELETE' }).then((result) => {
        if (!result.error || result.status === 404) setStores((current) => current.filter((store) => store.id !== owning.id))
      })
    }
    setConversations((c) => c.filter((x) => x.id !== conversationId))
    if (convId === conversationId) { setConvId(undefined); setMsgs([]) }
    toast.success('Conversation deleted')
  }

  const appendChunk = (chunk: string) => {
    setMsgs((prev) => {
      const last = prev[prev.length - 1]
      if (!last || last.role !== 'assistant') return [...prev, { role: 'assistant', content: chunk }]
      return prev.map((m, i) => i === prev.length - 1 ? { ...m, content: m.content + chunk } : m)
    })
  }

  const sendToAgent = useCallback(async (storeId: string, message: string, options?: { hasAttachments?: boolean; operation?: 'image-update' | 'generic'; signal?: AbortSignal }) => {
    const token = getToken()
    const signal = options?.signal
    const language = assistantLanguage()
    if (signal?.aborted || stoppedRef.current) return ''
    setMsgs((prev) => [...prev, { role: 'assistant', content: '' }])
    let streamedReply = ''
    try {
      const requestId = typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2)}`
      const res = await fetch(`${API_BASE}/api/v5/seltra/agent/stream`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Request-ID': requestId, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ storeId, message, conversationId: convId, hasAttachments: options?.hasAttachments, language }),
        signal,
      })
      if (signal?.aborted || stoppedRef.current) return ''
      if (!res.ok) {
        await res.text().catch(() => '')
        console.warn(JSON.stringify({
          event: 'frontend_agent_stream_failed',
          requestId: res.headers.get('X-Request-ID') ?? requestId,
          status: res.status,
        }))
      }
      if (res.ok && res.body) {
        const reader = res.body.getReader(); const dec = new TextDecoder()
        while (true) {
          if (signal?.aborted || stoppedRef.current) {
            await reader.cancel()
            return ''
          }
          const { value, done } = await reader.read(); if (done) break
          for (const line of dec.decode(value, { stream: true }).split(/\r?\n/).filter(Boolean)) {
            const norm = line.startsWith('data:') ? line.slice(5).trim() : line
            if (!norm || norm === '[DONE]') continue
            try {
              const j = JSON.parse(norm)
              if (j.conversationId) setConvId(j.conversationId)
              if (j.credits) setCredits(j.credits)
              const chunk = j.chunk ?? j.delta ?? j.text ?? j.reply ?? j.message ?? ''
              if (chunk) { streamedReply += chunk; appendChunk(chunk) }
              if (Array.isArray(j.actions)) j.actions.forEach((a: { action: string }) => {
                  if (a.action === 'ADD_PRODUCT' || a.action === 'SET_HERO_TEXT' || a.action === 'REFETCH_STOREFRONT') { setRev((v) => v + 1); void loadStores() }
              })
            } catch { streamedReply += norm; appendChunk(norm) }
          }
        }
        if (stoppedRef.current) return ''
        const safeReply = merchantFacingAgentReply(streamedReply)
        if (safeReply !== streamedReply) {
          setMsgs((prev) => prev.map((m, i) => i === prev.length - 1 ? { ...m, content: safeReply } : m))
        }
        return safeReply
      }
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') return ''
    }
    if (signal?.aborted || stoppedRef.current) return ''
    const { data, aborted } = await apiFetch<{ reply?: string; message?: string; conversationId?: string }>(
      '/api/v5/seltra/agent/message',
      { method: 'POST', body: JSON.stringify({ storeId, message, conversationId: convId, hasAttachments: options?.hasAttachments, language }), signal }
    )
    if (aborted || stoppedRef.current) return ''
   if (data?.conversationId) setConvId(data.conversationId)
    if ((data as { credits?: typeof credits })?.credits) setCredits((data as { credits?: typeof credits }).credits!)
    const reply = merchantFacingAgentReply(data?.reply ?? data?.message ?? '')
    setMsgs((prev) => prev.map((m, i) => i === prev.length - 1 ? { ...m, content: reply } : m))
    return reply
  }, [convId])

  // ── Runs the planner before kicking off a fresh build. If the planner comes
  // back with questions, we start the inline planner thread and wait for the
  // merchant to answer (or skip) before calling beginBuild. ──
  const startConv = async (prompt: string, signal?: AbortSignal) => {
    const limitCheck = await apiFetch<{ allowed: boolean; reason?: string; currentStoreCount?: number; maxStores?: number; plan?: 'free' | 'premium' }>('/api/v5/seltra/store/check-limit', { signal })
    if (limitCheck.aborted || signal?.aborted || stoppedRef.current) return
    if (limitCheck.error || !limitCheck.data) {
      toast.error(limitCheck.error || 'Could not check your project limit. Please try again.')
      setSending(false)
      return
    }
    if (!limitCheck.data.allowed) {
      setProjectLimitInfo(limitCheck.data ?? {})
      setProjectLimitOpen(true)
      setSending(false)
      return
    }

    setSending(true)
    const { data: conversation, aborted } = await createConversation(stripFigmaContext(prompt), signal)
    if (aborted || signal?.aborted || stoppedRef.current) return
    if (conversation) { setConvId(conversation.id); setConversations((c) => [conversation, ...c]) }
    setMsgs([{ role: 'user', content: prompt, createdAt: new Date().toISOString() }])
    await saveMessage(conversation?.id, 'user', prompt, 'build')
    if (signal?.aborted || stoppedRef.current) return

    const plan = await runPlanner(prompt, signal)
    if (signal?.aborted || stoppedRef.current) return
    if (plan) {
      beginPlannerThread(prompt, plan)
      return
    }
    await beginBuild(prompt, conversation?.id, undefined, signal)
  }

  // ── Planner thread: pushes the summary + first question into the message
  // list, then advances one question at a time as the merchant answers. ──
  const beginPlannerThread = (prompt: string, result: PlannerResult) => {
    setPlannerPrompt(prompt)
    setPlannerQueue(result.questions)
    setPlannerIndex(0)
    setPlannerAnswers({})
    setMsgs((prev) => [
      ...prev,
      { role: 'assistant', content: result.inferredSummary },
      { role: 'planner-question', content: '', question: result.questions[0] },
    ])
    setSending(false)
  }

  const answerPlannerQuestion = async (value: string) => {
    const q = plannerQueue[plannerIndex]
    if (!q) return
    const updatedAnswers = { ...plannerAnswers, [q.id]: value }
    setPlannerAnswers(updatedAnswers)
    // Replace the just-answered question bubble with the merchant's answer,
    // exactly like a normal chat turn.
    setMsgs((prev) => [...prev.slice(0, -1), { role: 'user', content: value, createdAt: new Date().toISOString() }])

    const nextIndex = plannerIndex + 1
    if (nextIndex < plannerQueue.length) {
      setPlannerIndex(nextIndex)
      setMsgs((prev) => [...prev, { role: 'planner-question', content: '', question: plannerQueue[nextIndex] }])
    } else {
      setPlannerQueue([])
      setPlannerIndex(0)
      const enriched = mergeAnswersIntoPrompt(plannerPrompt, updatedAnswers)
      const signal = armWork()
      setSending(true)
      await beginBuild(enriched, convId, updatedAnswers, signal)
    }
  }

  const skipPlannerThread = async () => {
    if (!plannerPrompt) return
    setPlannerQueue([])
    setPlannerIndex(0)
    const signal = armWork()
    setSending(true)
    await beginBuild(plannerPrompt, convId, undefined, signal)
  }

  respondToCoreQuestionnaireRef.current = respondToCoreQuestionnaire
  const runCorePrompt = async (text: string, requestedMode: 'build' | 'plan' | 'chat', store: StoreData, stagedFiles: File[] = [], resumeExistingChat = false, optimistic = false) => {
    if (corePromptInFlightRef.current) return
    corePromptInFlightRef.current = true
    coreAppSourceWrittenRef.current = false
    // A turn only counts as a build once this turn approves a blueprint (or starts from a design). Left over from an
    // earlier turn, it made a reply that rightly changed nothing ("already built") show as a stopped build.
    coreBuildActiveRef.current = false
    coreSourceEditsRef.current = 0
    completionTonePlayedForRef.current = ''
    unlockCompletionTone()
    // A build asked for in a chat turns it into a store: the server clears the flag on run start, this keeps the screen in step.
    if (requestedMode === 'build' && isConversationOnly(store)) {
      const promoted = { ...store, canonical: { ...store.canonical, conversationOnly: false } } as StoreData
      store = promoted
      setStores((current) => current.map((item) => item.id === promoted.id ? promoted : item))
      if (activeStore?.id === promoted.id) storeContext.setActiveStore(promoted)
    }
    if (requestedMode === 'build') buildAwaitingPreviewRef.current = true
    const tenantId = store.id
    coreLastPromptRef.current = { text, mode: requestedMode, store }
    quietConnectRef.current = false
    if (!tenantId) {
      corePromptInFlightRef.current = false
      setSending(false)
      setCoreStartupStatus('')
      toast.error('This store is missing its workspace ID. Refresh the dashboard and try again.')
      return
    }
    setCoreWorkspaceOpened(true)
    const existingClient = coreTenantRef.current === tenantId ? coreClientRef.current : null
    coreTenantRef.current = tenantId
    const getSession = () => getCoreSession(tenantId)
    const refreshSession = () => getCoreSession(tenantId, true)
    const client = existingClient ?? new CoreClient(getSession, refreshSession)
    coreClientRef.current = client
    // Very large photos are scaled down first, so they upload quickly and fit the size limits.
    const files = await Promise.all([...coreFiles, ...stagedFiles].map(shrinkImage))
    if (files.length > MAX_PROMPT_ATTACHMENTS) {
      corePromptInFlightRef.current = false
      setSending(false)
      setCoreStartupStatus('')
      toast.message(`You can attach up to ${MAX_PROMPT_ATTACHMENTS} files to one message. Remove ${files.length - MAX_PROMPT_ATTACHMENTS} and try again.`)
      return
    }
    const oversizedFile = files.find((file) =>
      file.size > (file.name.toLowerCase().endsWith('.pdf') ? 5 : 6) * 1024 * 1024,
    )
    if (oversizedFile) {
      corePromptInFlightRef.current = false
      setSending(false)
      setCoreStartupStatus('')
      const limit = oversizedFile.name.toLowerCase().endsWith('.pdf') ? '5 MiB' : '6 MiB'
      toast.message(`${oversizedFile.name} is over ${limit}. Choose a smaller file and try again.`)
      return
    }
    if (files.reduce((total, file) => total + file.size, 0) > 6 * 1024 * 1024) {
      corePromptInFlightRef.current = false
      setSending(false)
      setCoreStartupStatus('')
      toast.message('Those files are a little too large together. Try fewer or smaller files (6 MB total).')
      return
    }
    // Never start a build the merchant cannot finish: the Backend refuses it too, but saying so before
    // anything starts keeps the prompt in the composer and explains what to do.
    const firstBuildLikely = requestedMode === 'build' && !resumeExistingChat && !coreAppRef.current && !store.dashboardApp
    const balanceOf = (value: typeof credits) => value ? (value.balance ?? Math.max(0, value.limit - value.used)) : undefined
    const neededOf = (value: typeof credits) => value?.estimates && requestedMode !== 'chat' ? (firstBuildLikely ? value.estimates.firstBuild : value.estimates.edit) : 0
    let creditsNow = credits
    // The saved figure can be from while an earlier build was still holding the balance (it reads 0 then), so
    // never refuse on it: ask the Backend for the balance as it is now first.
    if ((balanceOf(creditsNow) ?? Infinity) < neededOf(creditsNow)) {
      const fresh = await apiFetch<NonNullable<typeof credits>>('/api/v5/builder/credits', { cache: 'no-store' })
      if (fresh.data) {
        creditsNow = fresh.data
        setCredits(fresh.data)
        writeCache(cacheKey('credits', user?.id), fresh.data)
      }
    }
    const creditBalanceNow = balanceOf(creditsNow)
    const creditsNeeded = neededOf(creditsNow)
    if (creditBalanceNow !== undefined && creditsNeeded > 0 && creditBalanceNow < creditsNeeded) {
      corePromptInFlightRef.current = false
      setSending(false)
      setCoreStartupStatus('')
      const resets = creditsNow?.period === 'month' ? 'on the 1st of next month' : 'at midnight UTC'
      toast.error(
        firstBuildLikely
          ? `A complete first build needs about ${creditsNeeded} credits and you have ${creditBalanceNow}. Your credits reset ${resets}. Chat is still free in the meantime.`
          : `This change needs at least ${creditsNeeded} credits and you have ${creditBalanceNow}. Your credits reset ${resets}.`,
        user?.plan === 'premium' ? undefined : { action: { label: 'Upgrade', onClick: () => setBillingPlansOpen(true) } },
      )
      return
    }
    shouldFollowStreamRef.current = true
    setHasNewActivity(false)
    setWorkflowRunId('')
    setClientRunSteps([])
    setCoreWatchdogAcceptedRunId('')
    setSending(true)
    logCorePhase('prompt submitted')
    logCorePhase('project create')
    setAgentStreamPhase('submitted')
    setCoreStartupStatus('')
    setCoreUnderstanding('')
    setBuildProgress(null)
    previewProbeGenerationRef.current += 1
    // An edit to a project that already has a live preview keeps that preview on screen (it hot reloads);
    // only a first build starts from an empty pane.
    const keepsLivePreview = Boolean(corePreviewUrlRef.current && coreAppRef.current)
    if (!keepsLivePreview) {
      previewProbeUrlRef.current = ''
      setCorePreviewUrl('')
    }
    setCorePreviewScreenshot('')
    setCorePreviewError('')
    setCoreConnectionError('')
    setCorePreviewConsole([])
    void getSession().catch((error) => {
      console.warn('[builder] Project session request failed; technical detail is in the backend log.', { projectId: tenantId, errorClass: error instanceof Error ? error.name : typeof error })
    })
    // A brand-new project: generate the real questions from THIS prompt right now, in the Backend, so the
    // merchant answers while the sandbox boots instead of waiting for the agent to produce its own.
    preAnsweredRef.current = false
    preShownRef.current = false
    preAnswersRef.current = null
    preBriefRef.current = ''
    prePlanRef.current = null
    // An imported design is the specification: no questions or blueprint step, now or on later edits.
    const fromDesign = requestedMode === 'build' && text.includes(FIGMA_CONTEXT_MARKER)
    if (fromDesign) localStorage.setItem(`seltra:core:blueprint-approved:${tenantId}`, '1')
    const isNewProjectBuild = requestedMode === 'build' && !resumeExistingChat && !coreAppRef.current && !store.dashboardApp && localStorage.getItem(`seltra:core:blueprint-approved:${tenantId}`) !== '1' && text.trim().length > 0
    if (isNewProjectBuild) {
      let resolveAnswers: (answers: Record<string, string> | null) => void = () => undefined
      const promise = new Promise<Record<string, string> | null>((resolve) => { resolveAnswers = resolve })
      prePlanRef.current = { promise, resolve: resolveAnswers }
      void (async () => {
        const plan = await Promise.race([
          apiFetch<PlannerResult>('/api/v5/seltra/store/plan', { method: 'POST', body: JSON.stringify({ prompt: text }) }).then((result) => result.data),
          new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 30_000)),
        ]).catch(() => null)
        // Only questions a model wrote for THIS prompt are shown; the canned fallback is never presented as a questionnaire.
        // A short or vague prompt comes back with a specific brief written from the merchant's signup profile; the build agent gets it too.
        if (plan?.source === 'model' && typeof plan.enhancedBrief === 'string') preBriefRef.current = plan.enhancedBrief.slice(0, 1200)
        const usable = plan && plan.source === 'model' && Array.isArray(plan.questions) ? plan.questions.filter((question) => question?.id && question.question).slice(0, 4) : []
        // The name the merchant signed up with is the store's name unless they say otherwise; it is also the web address.
        const registeredName = usableProfileValue(merchantProfile?.storeName) || usableProfileValue(merchantProfile?.businessName)
        const nameQuestions: CoreQuestionnaire['questions'] = registeredName ? storeNameQuestions(registeredName) : []
        if ((!usable.length && !nameQuestions.length) || coreQuestionnaireRef.current || prePlanRef.current?.promise !== promise) { resolveAnswers(null); return }
        preQuestionTextRef.current = { ...Object.fromEntries(usable.map((question) => [question.id, question.question])), ...Object.fromEntries(nameQuestions.map((question) => [question.id, question.question])) }
        const questions: CoreQuestionnaire['questions'] = [...nameQuestions, ...usable.map((question) => ({
          id: question.id,
          type: (question.options?.length ? 'radio' : 'text') as 'radio' | 'text',
          question: question.question,
          why: question.why,
          options: question.options?.length ? question.options : undefined,
          required: false,
          placeholder: question.options?.length ? undefined : 'Your answer (or leave empty and Seltra will decide)',
        }))]
        const questionnaire = { requestId: 'pre-plan', chatId: coreChatRef.current ?? -1, questions }
        coreQuestionnaireRef.current = questionnaire
        preShownRef.current = true
        setCoreQuestionnaire(questionnaire)
        setAgentStreamPhase('asking')
        setSidebarOpen(false)
        if (plan?.inferredSummary && !/^Building a first version based on/i.test(plan.inferredSummary)) updateCoreAssistantMessage(plan.inferredSummary)
        // A merchant who steps away is not skipped after a few minutes: the card waits for them. Only after a long absence
        // (30 minutes, the page in the background) does the run carry on with Seltra's own choices.
        window.setTimeout(() => {
          if (coreQuestionnaireRef.current?.requestId !== 'pre-plan') return
          if (typeof document !== 'undefined' && document.visibilityState === 'visible') return
          void respondToCoreQuestionnaireRef.current(null)
        }, 30 * 60_000)
      })()
    }
    // Intent starts on send without waiting for project session or workspace.
    void fastIntentPromiseRef.current?.then(({ name }) => localStorage.setItem(`seltra:core:project-title:${tenantId}`, name))
    const imageFiles = files.filter((file) => file.type.startsWith('image/'))
    const otherFiles = files.filter((file) => !file.type.startsWith('image/'))
    const imageAttachments = optimistic ? [] : imageFiles.map((file) => {
      const url = URL.createObjectURL(file)
      coreMessageAttachmentUrlsRef.current.push(url)
      return { type: 'image' as const, name: file.name, url }
    })
    const userMessageCreatedAt = new Date().toISOString()
    const row = { role: 'user' as const, content: `${text}${otherFiles.length ? `${text ? '\n' : ''}Attached: ${otherFiles.map((file) => file.name).join(', ')}` : ''}`, attachments: imageAttachments, createdAt: userMessageCreatedAt, mode: requestedMode }
    coreReplyRef.current = ''; coreReplyShownOffsetRef.current = 0; corePlanTextRef.current = ''; corePlanSavedRef.current = false
    setCoreFrameError('')
    setCoreNoResponse(false)
    if (!optimistic) setMsgs((current) => {
      coreMessageRef.current = current.length + 1
      return [...current, row, { role: 'assistant', content: '', mode: requestedMode }]
    })
    const unsentFiles = coreFiles
    setCoreFiles([])
    let dispatchRunIdForCatch: string | undefined
    let coreDispatchAccepted = false
    const runKey = crypto.randomUUID()
    const previousRunId = resumeExistingChat ? coreRunRef.current?.id : undefined
    const runStartPromise = (async () => {
      return previousRunId
        ? apiFetch<{ id: string }>(`/api/v5/runs/${encodeURIComponent(previousRunId)}/continue`, { method: 'POST' })
        : apiFetch<{ id: string }>(`/api/v5/runs`, {
          method: 'POST',
          headers: { 'Idempotency-Key': runKey },
          body: JSON.stringify({ projectId: tenantId, workspaceId: user?.id, idempotencyKey: runKey, mode: requestedMode }),
        })
    })()
    void runStartPromise.then((runStart) => {
      if (!runStart.data?.id) return
      dispatchRunIdForCatch = runStart.data.id
      localRunProjectRef.current = { projectId: tenantId, runId: runStart.data.id }
      setWorkflowRunId(runStart.data.id)
      if (previousRunId) return
      coreRunRef.current = { id: runStart.data.id, idempotencyKey: runKey, startedAt: Date.now() }
      setCoreStartupStatus('Preparing workspace')
      void apiFetch(`/api/v5/runs/${encodeURIComponent(runStart.data.id)}/events`, {
        method: 'POST',
        body: JSON.stringify({
          type: 'phase.changed',
          phase: 'preparing',
          agent: 'supervisor',
          eventKey: crypto.randomUUID(),
          state: 'queued',
          payload: {
            status: 'Preparing workspace',
            ...(coreClientRef.current?.traceId
              ? { coreTraceId: coreClientRef.current.traceId }
              : {}),
          },
        }),
      }).then(({ error }) => {
        if (error) console.warn('[builder] Could not persist queued run status', { runId: runStart.data!.id, error })
      })
    }).catch(() => undefined)
    let dashboardConversationId = coreDashboardConversationRef.current
    if (dashboardConversationId && store.id) {
      const known = conversations.find((conversation) => conversation.id === dashboardConversationId)
      if (!known?.store_id) linkConversationStore(dashboardConversationId, store.id)
    }
    const dashboardConversationPromise = (async () => {
      if (dashboardConversationId) return dashboardConversationId
      const createdConversation = await createConversation(stripFigmaContext(text) || store.name, undefined, store.id)
      if (createdConversation.error || !createdConversation.data) throw new Error(createdConversation.error || 'Could not save this conversation.')
      dashboardConversationId = createdConversation.data.id
      logCorePhase('dashboard conversation ready')
      coreDashboardConversationRef.current = dashboardConversationId
      setConvId(dashboardConversationId)
      setConversations((current) => [createdConversation.data!, ...current])
      return dashboardConversationId
    })()
    void dashboardConversationPromise
      .then((conversationId) => { if (store.id) rememberConversationStore(conversationId, store.id); return saveMessage(conversationId, 'user', row.content, requestedMode) })
      .catch(() => toast.error('Seltra could not sync this conversation yet. Your request is still being prepared.'))
    // The project's app index does not need the runtime: fetch it while the sandbox starts instead of after.
    const indexedAppsPromise = apiFetch<Array<{ coreAppId: number; name: string }>>(`/api/v5/builder/apps?tenantId=${encodeURIComponent(tenantId)}`).catch(() => ({ data: [] as Array<{ coreAppId: number; name: string }> }))
    try {
      const runtimeStarted = Date.now()
      // A tab left idle had its connection parked by Core: bring it back before waiting for it.
      coreEventsRef.current?.wake()
      // The gateway can spend several minutes starting a tenant runtime
      // before its event socket supplies the RPC session ID.
      while (!coreRuntimeRef.current && Date.now() - runtimeStarted < CORE_RUNTIME_CONNECTION_TIMEOUT_MS) await new Promise((resolve) => setTimeout(resolve, 100))
      const runtime = coreRuntimeRef.current
      if (!runtime) throw new Error(coreGatewayError || 'Seltra runtime did not connect within 10 minutes. Check the Core service status and try again.')
      logCorePhase('workspace ready')
      setAgentStreamPhase('narrating')
      setCoreStartupStatus('Workspace is ready')
      const coreMode = requestedMode === 'chat' ? 'ask' : requestedMode
      const storedApp = (() => { try { return JSON.parse(localStorage.getItem(`seltra:core:last-app:${tenantId}`) ?? 'null') as { appId?: number; chatId?: number } | null } catch { return null } })()
      if (resumeExistingChat && (!storedApp?.appId || !storedApp.chatId)) throw new Error('The saved project chat is no longer available. Send a new prompt to continue.')
      let appId = storedApp?.appId
      // The browser can retain an app ID after its Core workspace was reset,
      // restored from backup, or the app was deleted. Core's create-chat path
      // assumes the ID resolves and can otherwise throw while reading app.id.
      if (appId && Number.isSafeInteger(appId) && appId > 0) {
        try {
          await client.invoke('get-app', [appId], runtime)
        } catch {
          appId = undefined
          localStorage.removeItem(`seltra:core:last-app:${tenantId}`)
        }
      } else {
        appId = undefined
        localStorage.removeItem(`seltra:core:last-app:${tenantId}`)
      }
      if (!appId) {
        setCoreStartupStatus('')
        const apps = await indexedAppsPromise
        for (const existingApp of apps.data ?? []) {
          if (!Number.isSafeInteger(existingApp.coreAppId) || existingApp.coreAppId <= 0) continue
          try {
            await client.invoke('get-app', [existingApp.coreAppId], runtime)
            appId = existingApp.coreAppId
            break
          } catch {
            // A stale tenant-app sync row should not prevent creating/opening
            // an app that actually exists in this Core workspace.
          }
        }
      }
      // Recover apps created before Nest received its TenantApp sync event.
      // Core owns the workspace app list, so consult it before creating a
      // duplicate when the Seltra index is temporarily behind.
      if (!appId) {
        setCoreStartupStatus('')
        try {
          const runtimeApps = await client.invoke<{ apps?: Array<{ id: number; name: string }> }>('list-apps', [], runtime)
          const existingRuntimeApp = runtimeApps.apps?.find((app) => Number.isSafeInteger(app.id) && app.id > 0)
          if (existingRuntimeApp) appId = existingRuntimeApp.id
        } catch {
          // An empty workspace is the normal first-prompt case.
        }
      }
      let appName = store.name
      let chatId: number | undefined
      let continuingPlan = false
      if (appId) {
        if (storedApp?.chatId) {
          try {
            const previousChat = await client.invoke<{ chatMode?: string }>('get-chat', [storedApp.chatId], runtime)
            chatId = storedApp.chatId
            continuingPlan = previousChat.chatMode === 'plan'
          } catch { /* Recover the latest project chat from Core below. */ }
        }
        if (!chatId) {
          try {
            const chats = await client.invoke<Array<{ id: number; chatMode?: string | null; createdAt: Date }>>('get-chats', [appId], runtime)
            const previousChat = [...chats].sort((left, right) =>
              (safeDate(right.createdAt, 0)?.getTime() ?? 0) - (safeDate(left.createdAt, 0)?.getTime() ?? 0),
            )[0]
            if (previousChat && Number.isSafeInteger(previousChat.id) && previousChat.id > 0) {
              chatId = previousChat.id
              continuingPlan = previousChat.chatMode === 'plan'
            }
          } catch { /* A project without Core chat history starts a new conversation. */ }
        }
        if (!chatId) {
          if (resumeExistingChat) throw new Error('The saved project conversation could not be recovered. Refresh the workspace and try again.')
          const chat = await client.invoke<number>('create-chat', [{ appId, initialChatMode: coreMode }], runtime)
          if (!Number.isSafeInteger(chat) || chat <= 0) throw new Error('Seltra returned an invalid chat ID.')
          chatId = chat
        }
      } else {
        if (resumeExistingChat) throw new Error('The saved Core app is no longer available. Send a new prompt to continue.')
        const proposedProjectName = localStorage.getItem(`seltra:core:project-title:${tenantId}`)?.slice(0, 48)
        const created = await client.invoke<{ app: { id: number; name: string }; chatId: number }>('create-app', [{ name: proposedProjectName || store.name || 'Seltra App', initialChatMode: coreMode }], runtime)
        if (!created?.app || !Number.isSafeInteger(created.app.id) || created.app.id <= 0 || !Number.isSafeInteger(created.chatId) || created.chatId <= 0) {
          const responseShape = created && typeof created === 'object'
            ? { keys: Object.keys(created), appType: typeof created.app, appIdType: typeof created.app?.id, chatIdType: typeof created.chatId }
            : { responseType: typeof created }
          console.warn('[builder] Core create-app returned an invalid response shape', { projectId: tenantId, ...responseShape })
          throw Object.assign(new Error('Seltra created an app but returned an invalid app or chat record. Refresh the workspace and try again.'), { code: 'INVALID_CREATE_APP_RESPONSE' })
        }
        appId = created.app.id
        appName = created.app.name
        chatId = created.chatId
        localStorage.setItem(`seltra:core:last-app:${tenantId}`, JSON.stringify({ appId, chatId }))
      }
      coreAppRef.current = appId
      if (coreChatRef.current !== chatId) {
        // The questions shown while the workspace boots belong to this run, not to the chat that is just being created:
        // clearing them here made the card vanish for anyone who took a moment, and the build carried on without their answers.
        if (coreQuestionnaireRef.current?.requestId !== 'pre-plan') {
          coreQuestionnaireRef.current = null
          setCoreQuestionnaire(null)
        }
        corePendingInputsRef.current = []
        setCorePendingInputs([])
        setCoreGenericEvents([])
        setCoreWatchdog(null)
        coreTodosRef.current = null
        setCoreTodos(null)
        coreTodoProgressRef.current = undefined
        setCoreTodoOutcomeState(null)
        setCoreBlueprint(null)
        setWorkflowBlueprint(null)
        setCoreBlueprintName('')
        coreBlueprintRef.current = null
      }
      coreChatRef.current = chatId
      localStorage.setItem(`seltra:core:last-app:${tenantId}`, JSON.stringify({ appId, chatId }))
      dashboardConversationId = await dashboardConversationPromise
      const serializedAttachments = await Promise.all(
        files.map(async (file) => ({
          name: file.name,
          type: file.type || 'application/octet-stream',
          data: await new Promise<string>((resolve, reject) => {
            const reader = new FileReader()
            reader.onload = () => {
              const dataUrl = String(reader.result ?? '')
              if (!dataUrl.startsWith('data:') || !dataUrl.includes(';base64,')) {
                reject(new Error(`Could not encode ${file.name}.`))
                return
              }
              // The chat intent schema and main-process decoder require the
              // complete data URL, including its MIME type and base64 marker.
              resolve(dataUrl)
            }
            reader.onerror = () => reject(new Error(`Could not read ${file.name}.`))
            reader.readAsDataURL(file)
          }),
          attachmentType: 'chat-context' as const,
        })),
      )
      logCorePhase('attachments serialized')
      setCoreStartupStatus('')
      const machine = { protocolVersion: 1, machineId: 'chat_stream', encodedKey: { chatId } }
      const actor = await client.invoke<{ actorInstanceId: string; revision: number; encodedState: { stopPolicyVersion?: number } }>('distributed-machine:subscribe', [machine], runtime)
      logCorePhase('agent actor subscribed')
      const operationId = crypto.randomUUID()
      const intentId = crypto.randomUUID()
      const userPrompt = text || 'Use the attached files as context for this app.'
      // The questions were generated and shown while the workspace booted; their answers go in the first prompt.
      // Wait for the answers, but never on one promise alone: a run was seen to hang here although the card had been answered
      // and closed. It also finishes as soon as the card was shown and is gone (answered or skipped).
      logCorePhase(prePlanRef.current ? 'waiting for pre-plan answers' : 'no pre-plan answers to wait for')
      const preAnswers = prePlanRef.current
        ? await new Promise<Record<string, string> | null>((resolve) => {
          let finished = false
          const finish = (value: Record<string, string> | null) => { if (finished) return; finished = true; window.clearInterval(poll); resolve(value) }
          void prePlanRef.current?.promise.then(finish)
          const poll = window.setInterval(() => {
            if (preAnsweredRef.current || (preShownRef.current && coreQuestionnaireRef.current?.requestId !== 'pre-plan')) finish(preAnswersRef.current)
          }, 250)
        })
        : null
      logCorePhase(`pre-plan answers ready (${preAnswers ? Object.keys(preAnswers).length : 0} answers go to the agent)`)
      prePlanRef.current = null
      const registeredStoreName = usableProfileValue(merchantProfile?.storeName) || usableProfileValue(merchantProfile?.businessName) || ''
      const chosenStoreName = preAnswers ? chosenStoreNameFrom(preAnswers, registeredStoreName) : ''
      if (chosenStoreName && chosenStoreName !== store.name) {
        const slug = slugifyStoreName(chosenStoreName)
        let renamed = await apiFetch<StoreData>(`/api/v5/seltra/store/${encodeURIComponent(tenantId)}`, { method: 'PATCH', body: JSON.stringify({ name: chosenStoreName, ...(slug ? { slug } : {}) }) })
        if (renamed.error && slug) renamed = await apiFetch<StoreData>(`/api/v5/seltra/store/${encodeURIComponent(tenantId)}`, { method: 'PATCH', body: JSON.stringify({ name: chosenStoreName }) })
        if (renamed.data) {
          const named = { ...store, ...renamed.data, name: chosenStoreName } as StoreData
          setStores((current) => current.map((item) => item.id === tenantId ? named : item))
          storeContext.setActiveStore(named)
          localStorage.setItem(`seltra:core:project-title:${tenantId}`, chosenStoreName)
        }
      }
      const answeredPairs = preAnswers ? Object.entries(preAnswers).filter(([id]) => id !== 'store_name_custom') : []
      const nameLine = chosenStoreName ? `\n\nThe store's name is "${chosenStoreName}". Use exactly this name for the brand, headings, page titles and web address. Do not invent a different name.` : ''
      const briefLine = preBriefRef.current ? `\n\nExpanded brief (the request was short, so Seltra filled it in from the merchant's profile; follow it, and treat guesses as assumptions to confirm):\n${preBriefRef.current}` : ''
      const promptWithAnswers = preAnswers
        ? `${userPrompt}${briefLine}\n\nThe merchant answered these planning questions:\n${answeredPairs.map(([id, answer]) => `- ${preQuestionTextRef.current[id] ?? id}: ${answer}`).join('\n')}${nameLine}`
        : `${userPrompt}${briefLine}`
      setCoreStreamingPreview('')
      // The merchant already answered the plan questions and pressed Continue to build: a questionnaire the build agent
      // still raises is answered from the approved plan in the background, so the build never stalls on a repeat question.
      if (coreMode === 'build' && continuingPlan && !preAnsweredRef.current) {
        preAnsweredRef.current = true
        preAnswersRef.current = { plan: 'Follow the approved plan in this conversation and use your best judgement for anything it does not cover.' }
      }
      const blueprintApproved = localStorage.getItem(`seltra:core:blueprint-approved:${tenantId}`) === '1'
      const prompt = resumeExistingChat
        ? `Continue the existing project from its current files and conversation. Preserve completed work, identify the unfinished build steps, and continue until the app builds and a working preview is available. Do not restart or recreate completed work.\n\n${userPrompt}`
        : coreMode === 'build' && continuingPlan && !blueprintApproved
        ? `Continue from the completed plan in this conversation. The planning questionnaire has already been answered in this chat; do not ask it again. First call write_app_blueprint to present the initial app blueprint for approval. Do not create todos, edit files, or call implementation tools before the user approves the blueprint. After approval, implement the completed plan and carry it through to a working preview.\n\n${userPrompt}`
        : coreMode === 'build' && continuingPlan
          ? `Continue from the completed plan in this conversation and implement it now. Use the plan as the implementation specification, create/update the todo list, and carry the work through to a working preview.\n\n${userPrompt}`
          : coreMode === 'build' && !blueprintApproved && preAnswers
            ? `The merchant has already answered the planning questions (their answers are below). Do not call planning_questionnaire. First call write_app_blueprint to present the initial app blueprint for approval. Do not create todos, edit files, or call implementation tools before the user approves the blueprint. After approval, implement the app and carry it through to a working preview.\n\n${promptWithAnswers}`
          : coreMode === 'build' && !blueprintApproved
            ? `This app still needs its initial blueprint. Make planning_questionnaire your first tool call. Seltra's fast model will generate 3-5 distinct questions grounded in the request. Do not call update_todos, write files, or use implementation tools until the user answers and approves the blueprint.\n\n${userPrompt}`
          : userPrompt
      const intent = { schemaVersion: 1, intentId, chatId, appId, invocationRef: { kind: 'chat-stream', entityKey: chatId, operationId }, prompt, redo: false, attachments: serializedAttachments, selectedComponents: coreSelectedRef.current.map(({ id, name, runtimeId, relativePath, lineNumber, columnNumber }) => ({ id, name, ...(runtimeId ? { runtimeId } : {}), relativePath, lineNumber, columnNumber })), requestedChatMode: coreMode }
      const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(intent))))
      const payloadHash = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
      coreIntentRef.current = intentId
      coreCompletedIntentRef.current = undefined
      setCoreStartupStatus('')
      setCoreStartupStatus('')
      logCorePhase('dispatch requested')
      const runStart = await runStartPromise
      if (!runStart.data?.id) throw new Error(runStart.error || 'Could not save this build run.')
      logCorePhase('run record ready')
      coreRunCompletedRef.current = false
      coreToolFailuresRef.current.clear()
      coreImageFallbacksRef.current.clear()
      coreRunFinalizationRef.current = undefined
      coreRunRef.current = { id: runStart.data.id, idempotencyKey: runKey, startedAt: Date.now() }
      localRunProjectRef.current = { projectId: tenantId, runId: runStart.data.id }
      setWorkflowRunId(runStart.data.id)
      coreTodoProgressRef.current = undefined
      setCoreTodoOutcomeState({ runId: runStart.data.id, chatId, outcome: 'running' })
      const workspaceReadyTimer = beginRunTiming('workspace_ready', { runId: runStart.data.id, projectId: tenantId })
      const dispatchRunId = runStart.data.id
      dispatchRunIdForCatch = dispatchRunId
      const startEvent = await apiFetch(`/api/v5/runs/${encodeURIComponent(dispatchRunId)}/events`, {
        method: 'POST',
        body: JSON.stringify({ type: 'run.started', phase: 'planning', agent: 'builder', eventKey: crypto.randomUUID(), state: 'running', payload: { coreTraceId: client.traceId } }),
      })
      if (startEvent.error) console.warn('[builder] Could not persist run start event', { runId: dispatchRunId, error: startEvent.error })
      flushPendingBrowserQaRef.current()
      const planTiming = beginRunTiming('plan_llm', { chatId, appId, mode: coreMode, runId: dispatchRunId })
      const receipt = await client.invoke<{ kind: string; reason?: string }>('distributed-machine:dispatch', [{ ...machine, expectedActorInstanceId: actor.actorInstanceId, expectedRevision: actor.revision, messageId: crypto.randomUUID(), encodedEvent: { type: 'SUBMIT', intent: { ...intent, payloadHash }, observedStopPolicyVersion: actor.encodedState.stopPolicyVersion ?? 0 } }], runtime)
      if (receipt.kind !== 'applied' && receipt.kind !== 'replayed') throw new Error(receipt.reason || `Core accepted no work (${receipt.kind}).`)
      planTiming({ status: receipt.kind, appId, chatId, runId: dispatchRunId })
      // The dev server (and the first dependency install) normally starts on blueprint approval, which a design skips.
      if (fromDesign) {
        coreBuildActiveRef.current = true
        startDevServerRef.current(runtime, appId)
        setPreviewOpen(true)
      }
      workspaceReadyTimer({ runId: dispatchRunId, projectId: tenantId, status: 'ready' })
      coreDispatchAccepted = true
      setCoreWatchdogAcceptedRunId(dispatchRunId)
      setWorkflowRunId(dispatchRunId)
      logCorePhase('prompt received')
      void apiFetch(`/api/v5/runs/${encodeURIComponent(dispatchRunId)}/events`, {
        method: 'POST',
        body: JSON.stringify({ type: 'phase.changed', phase: 'planning', agent: 'supervisor', eventKey: crypto.randomUUID(), payload: { status: 'Planning your app', coreTraceId: client.traceId } }),
      })
      const heartbeat = () => {
        if (coreRunRef.current?.id !== dispatchRunId) return
        void apiFetch(`/api/v5/runs/${encodeURIComponent(dispatchRunId)}/events`, {
          method: 'POST', cache: 'no-store',
          body: JSON.stringify({ type: 'run.heartbeat', payload: { chatId, appId, source: 'core_dispatch_pending', coreTraceId: client.traceId } }),
        })
      }
      if (coreRunHeartbeatRef.current) window.clearInterval(coreRunHeartbeatRef.current)
      heartbeat()
      coreRunHeartbeatRef.current = window.setInterval(heartbeat, 5000)
      corePromptInFlightRef.current = false
      // This heartbeat only covers the RPC acceptance window. Once Core has
      // accepted the intent, Core events own the worker lease; the dashboard
      // must not keep a stalled remote stream looking alive.
      if (coreRunHeartbeatRef.current) window.clearInterval(coreRunHeartbeatRef.current)
      coreRunHeartbeatRef.current = undefined
      if (coreRunRef.current?.id) {
        const acceptedRunId = coreRunRef.current.id
        void apiFetch(`/api/v5/runs/${encodeURIComponent(acceptedRunId)}/events`, {
          method: 'POST',
          body: JSON.stringify({ type: resumeExistingChat ? 'run.resumed' : 'run.started', phase: 'understand', agent: 'supervisor', eventKey: crypto.randomUUID(), state: 'running', payload: { chatId, appId, coreTraceId: client.traceId } }),
        }).catch(() => undefined)
      }
      setCoreStartupStatus('')
      setCoreSelectedComponents([])
      if (requestedMode === 'plan') toast.success('Plan request sent to Seltra.')
      void appName
    } catch (error) {
      corePromptInFlightRef.current = false
      const safeError = getSafeErrorDetails(error)
      if (!coreDispatchAccepted) {
        setCoreWatchdogAcceptedRunId('')
        setWorkflowRunId('')
        if (coreRunHeartbeatRef.current) window.clearInterval(coreRunHeartbeatRef.current)
        coreRunHeartbeatRef.current = undefined
      }
      if (!coreDispatchAccepted && dispatchRunIdForCatch) {
        const coreFrameDiagnostics = coreEventsRef.current?.getFrameDiagnostics() ?? []
        console.warn('[agent-stream] Core WebSocket frame diagnostics', {
          runId: dispatchRunIdForCatch,
          coreTraceId: client.traceId,
          frames: coreFrameDiagnostics,
        })
        void apiFetch(`/api/v5/runs/${encodeURIComponent(dispatchRunIdForCatch)}/events`, {
          method: 'POST',
          body: JSON.stringify({
            type: 'run.failed',
            eventKey: crypto.randomUUID(),
            state: 'failed',
            payload: {
              code: 'CORE_DISPATCH_FAILED',
              reason: safeError.errorMessage || 'Seltra could not start this request.',
              ...(safeError.errorCode ? { errorCode: safeError.errorCode } : {}),
              ...(safeError.status ? { status: safeError.status } : {}),
              coreTraceId: client.traceId,
              coreFrameDiagnostics,
            },
          }),
        }).then(({ error: persistError }) => {
          if (persistError) console.warn('[builder] Could not persist the Core dispatch failure', { runId: dispatchRunIdForCatch, error: persistError })
        }).catch((persistError) => {
          console.warn('[builder] Could not persist the Core dispatch failure', { runId: dispatchRunIdForCatch, ...getSafeErrorDetails(persistError) })
        })
        setCoreTodoOutcomeState({ runId: dispatchRunIdForCatch, chatId: coreChatRef.current ?? -1, outcome: 'failed' })
        if (coreRunRef.current?.id === dispatchRunIdForCatch) coreRunRef.current = undefined
      }
      setSending(false)
      setCoreStartupStatus('')
      if (resumeExistingChat) setResumeProjectAvailable(true)
      console.warn('[agent-stream] Core workflow dispatch failed', {
        projectId: tenantId,
        appId: coreAppRef.current,
        chatId: coreChatRef.current,
        runId: dispatchRunIdForCatch,
        operationId: client.traceId,
        ...safeError,
      })
      if (!coreDispatchAccepted) {
        setInput((current) => current || stripFigmaContext(text))
        setCoreFiles((current) => (current.length ? current : unsentFiles))
      }
      // The gateway's preflight refused the prompt before any work started (no credits, or an earlier build still
      // holds them). Its message says why and what to do; refresh the balance so the credits card matches.
      const creditRefusal = ['CREDIT_LIMIT', 'CREDITS_HELD', 'CREDIT_CHECK_UNAVAILABLE'].includes(safeError.errorCode ?? '')
      if (creditRefusal) {
        void apiFetch<NonNullable<typeof credits>>('/api/v5/builder/credits', { cache: 'no-store' }).then((fresh) => {
          if (!fresh.data) return
          setCredits(fresh.data)
          writeCache(cacheKey('credits', user?.id), fresh.data)
        })
        if (safeError.errorCode === 'CREDIT_LIMIT' && user?.plan !== 'premium') setBillingPlansOpen(true)
      }
      // Upload, file-check and credit refusals say what to change; anything else stays generic.
      const explained = creditRefusal || safeError.errorCode === 'UPLOAD_LIMIT' || safeError.errorKind === 'validation' || safeError.errorMessage?.startsWith("You've reached today")
      const message = explained && safeError.errorMessage ? safeError.errorMessage : 'Something went wrong on our side. Your message is back in the box; try again.'
      dispatchWorkbench({ type: 'failed', friendlyMessage: message })
      captureWorkbenchEvent({ type: 'failed', friendlyMessage: message })
      setAgentStreamPhase('error')
    }
  }

  const openCoreBuilder = async (options: { prompt?: string; mode?: 'build' | 'plan' | 'chat'; option?: 'files' | 'figma'; figmaUrl?: string; autoSubmit?: boolean; optimistic?: boolean; storeOverride?: StoreData }): Promise<boolean | void> => {
    if (options.option === 'figma' && !options.figmaUrl?.trim()) {
      // A prompt carried over from the landing page stays in the composer.
      if (options.prompt) setInput((current) => current || options.prompt!)
      setFigmaUrl('')
      setFigmaDialogOpen(true)
      return
    }
    if (options.option === 'figma' && !/^https:\/\/(?:www\.)?figma\.com\/(?:design|file)\/[^/]+/i.test(options.figmaUrl!.trim())) {
      toast.error('Enter a valid Figma design or file link.')
      return false
    }
    // From the home screen an import only attaches the design; the send then starts a new project. A saved
    // project is used for the sign-in token alone and is never opened.
    const figmaFromHome = options.option === 'figma' && showAgentHome ? activeStore ?? stores[0] ?? null : null
    if (!figmaFromHome) {
      setCoreWorkspaceOpened(true)
      setProjectSessionActive(true)
    }
    const prompt = options.prompt?.trim() ?? ''
    let store = figmaFromHome ?? options.storeOverride ?? activeStore ?? null
    if (store && !activeStore && !figmaFromHome) storeContext.setActiveStore(store)
    if (!store) {
      setSending(true)
      try {
        const name = nameForMode(prompt, options.mode ?? builderMode)
        const pendingCreate = projectCreatePromiseRef.current?.prompt === prompt ? projectCreatePromiseRef.current.promise : null
        projectCreatePromiseRef.current = null
        const result = await (pendingCreate ?? apiFetch<{ store: StoreData }>('/api/v5/seltra/store/core-workspace', {
          method: 'POST', body: JSON.stringify({ name, prompt, mode: options.mode ?? builderMode }),
        }))
        if (!result.data?.store) throw new Error(result.error || 'Could not create the Core workspace.')
        logAgentTiming('project_create_response')
        store = result.data.store
        setStores((current) => [store!, ...current.filter((item) => item.id !== store!.id)])
        storeContext.setActiveStore(store)
      } catch (error) {
      console.warn('[agent-stream] project setup failed')
        const message = error instanceof Error ? error.message : ''
        if (message.includes('Free tier allows')) {
          setProjectLimitInfo({ plan: 'free', maxStores: 1 })
          setProjectLimitOpen(true)
        } else if (message.includes('Premium allows up to')) {
          setProjectLimitInfo({ plan: 'premium', maxStores: 3 })
          setProjectLimitOpen(true)
        }
        setAgentStreamPhase('error')
        setCoreGatewayError('Seltra could not prepare the app preview.')
        toast.error('Seltra could not prepare this app. Retry your request.')
        setSending(false)
        // Never lose what was typed: it goes back in the box, and is queued if the network was the problem.
        setInput(prompt)
        if (!navigator.onLine || /failed to fetch|network|load failed/i.test(message)) {
          queuePrompt(user?.id, undefined, prompt)
        }
        return
      }
      setSending(false)
    }
    if (options.option === 'figma') {
      const figmaUrl = options.figmaUrl!.trim()
      const figmaStore = store ?? activeStore
      if (!figmaStore?.id) { toast.error('Select a workspace before importing a Figma design.'); return false }
      if (!figmaFromHome) setSending(true)
      try {
        const sessionResult = await apiFetch<CoreSession>('/api/v5/builder/session', { method: 'POST', body: JSON.stringify({ tenantId: figmaStore.id }) })
        if (!sessionResult.data) throw new Error(sessionResult.error || 'Could not connect to Seltra Internal Server.')
        const coreUrl = process.env.NEXT_PUBLIC_CORE_URL?.replace(/\/$/, '')
        if (!coreUrl) throw new Error('The Seltra builder is not configured.')
        const response = await fetch(`${coreUrl}/api/figma/import`, {
          method: 'POST',
          headers: { authorization: `Bearer ${sessionResult.data.coreToken}`, 'content-type': 'application/json' },
          body: JSON.stringify({ url: figmaUrl }),
        })
        if (response.status === 409) {
          if (figmaAvailableRef.current === false) {
            toast.error('Figma import is not available right now. You can attach a PNG of the frame instead.')
          } else {
            setFigmaConnected(false)
            toast('Connect Figma to import this design.')
          }
          return false
        }
        const payload = await response.json().catch(() => ({})) as { reference?: { sourceUrl?: string; fileName?: string; retrievedAt?: string; pages?: Array<{ name: string; nodeId?: string; summary?: string }>; tokens?: Array<{ name: string; value: string; category: string }>; components?: Array<{ name: string; description?: string }>; assets?: Array<{ name: string; mimeType?: string; sourceUrl?: string }>; limitations?: string[]; layout?: string; brandName?: string; savedCopyFrom?: string }; previewImage?: { name?: string; mimeType?: string; base64?: string }; error?: { message?: string } }
        if (!response.ok || !payload.reference) {
          toast.error(response.status === 503 ? 'Figma import is not available right now. You can attach a PNG of the frame instead.' : payload.error?.message || 'Seltra could not import that Figma design. Check the link and retry.')
          return false
        }
        const reference = payload.reference
        const context = figmaDesignContext(reference)
        const previewUrl = figmaThumbnail(payload.previewImage, reference.assets)
        setFigmaImport({ fileName: reference.fileName || 'Figma design', sourceUrl: reference.sourceUrl || figmaUrl, previewUrl, context, file: previewFile(payload.previewImage) })
        if (reference.savedCopyFrom) toast(`Figma’s limit is reached, so this is the copy read at ${new Date(reference.savedCopyFrom).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}. Later changes are not included.`)
        else toast.success('Figma design added.')
        return true
      } catch {
        console.warn('[builder] Figma import failed; technical details are in Core logs.')
        toast.error('Seltra could not import that Figma design. Check the link and retry.')
        return false
      } finally {
        if (!figmaFromHome) setSending(false)
      }
      return
    }
    const staged = (window as Window & { __seltraBuilderFiles?: File[] }).__seltraBuilderFiles ?? []
    delete (window as Window & { __seltraBuilderFiles?: File[] }).__seltraBuilderFiles
    if (staged.length) setCoreFiles((current) => mergePromptFiles(current, staged))
    if (options.autoSubmit && prompt) {
      setInput('')
      clearPendingAttachment()
      await runCorePrompt(prompt, options.mode ?? builderMode, store!, staged, false, options.optimistic)
    }
  }

/**
 * Refuses a send that we already know cannot run (project limit reached, credits used up) before the message
 * joins the chat or anything is created: the prompt stays in the composer and the right dialog opens at once.
 * Blocks only on a fresh answer from the Backend, never on a cached figure alone.
 */
const blockedBeforeSend = async (mode: 'build' | 'plan' | 'chat' = builderMode): Promise<boolean> => {
  // Only a build makes a store, so a chat or a plan is never held back by the store limit.
  if (!activeStore && mode === 'build') {
    const premium = user?.plan === 'premium'
    if (storeList.length >= (premium ? 3 : 1)) {
      const limitCheck = await apiFetch<{ allowed: boolean; currentStoreCount?: number; maxStores?: number; plan?: 'free' | 'premium' }>('/api/v5/seltra/store/check-limit')
      if (limitCheck.data && !limitCheck.data.allowed) {
        setProjectLimitInfo(limitCheck.data)
        setProjectLimitOpen(true)
        return true
      }
    }
  }
  // Chat is free, so it is never held back by credits.
  if (mode === 'chat' || !credits) return false
  const firstBuild = mode === 'build' && !coreAppRef.current && !activeStore?.dashboardApp
  const balanceOf = (value: NonNullable<typeof credits>) => value.balance ?? Math.max(0, value.limit - value.used)
  const neededOf = (value: NonNullable<typeof credits>) => value.estimates ? (firstBuild ? value.estimates.firstBuild : value.estimates.edit) : 0
  const short = (value: NonNullable<typeof credits>) => balanceOf(value) <= 0 || balanceOf(value) < neededOf(value)
  if (!short(credits)) return false
  const fresh = await apiFetch<NonNullable<typeof credits>>('/api/v5/builder/credits', { cache: 'no-store' })
  if (!fresh.data) return false
  setCredits(fresh.data)
  writeCache(cacheKey('credits', user?.id), fresh.data)
  if (!short(fresh.data)) return false
  const resets = fresh.data.period === 'month' ? 'on the 1st of next month (UTC)' : 'at midnight UTC'
  const balance = balanceOf(fresh.data)
  toast.error(balance <= 0
    ? `You have used ${fresh.data.period === 'month' ? 'this month’s' : 'today’s'} credits. They reset ${resets}${user?.plan === 'premium' ? '' : ', or upgrade to keep building now'}. Chat is still free.`
    : `${firstBuild ? 'A complete first build' : 'This change'} needs about ${neededOf(fresh.data)} credits and you have ${balance}. Credits reset ${resets}.`)
  setBillingPlansOpen(true)
  return true
}

// Offline: keep the message, say so, and send it when the connection returns.
const queueIfOffline = () => {
  if (navigator.onLine) return false
  queuePrompt(user?.id, activeStore?.id, input.trim())
  toast.message('Queued, will send when you’re back online.', { id: 'offline-queued', duration: 60_000 })
  return true
}

// One chat turn: no sandbox, no run, no credits. The project exists only to keep the conversation (it is not a store).
const runChatTurn = async (question: string) => {
  const failed = (message: string) => {
    setSending(false)
    setAgentStreamPhase('idle')
    setMsgs((current) => {
      const next = [...current]
      const last = next[next.length - 1]
      if (last?.role === 'assistant' && !last.content.trim()) next.pop()
      return [...next, { role: 'assistant', content: message, mode: 'chat' as const }]
    })
  }
  try {
    let store = activeStore
    if (!store) {
      const created = await projectCreatePromiseRef.current?.promise
      projectCreatePromiseRef.current = null
      store = created?.data?.store ?? null
      if (!store) throw new Error(created?.error || 'Could not start this conversation.')
      storeContext.setActiveStore(store)
      setStores((current) => [store!, ...current.filter((item) => item.id !== store!.id)])
    }
    const history = msgs
      .filter((message): message is Msg & { role: 'user' | 'assistant' } => (message.role === 'user' || message.role === 'assistant') && Boolean(message.content?.trim()))
      .slice(-10)
      .map((message) => ({ role: message.role, content: message.content.slice(0, 2000) }))
    const answer = await apiFetch<{ reply: string; action?: { token: string; kind: string; confirmLabel: string } }>('/api/v5/seltra/agent/chat', {
      method: 'POST',
      body: JSON.stringify({ message: question, history, projectId: store.id, language: assistantLanguage() }),
    })
    if (!answer.data?.reply) {
      failed(answer.status === 429 ? 'You are sending messages very quickly. Give it a moment and try again.' : 'I could not answer that just now. Please try again.')
      return
    }
    const reply = answer.data.reply
    const commerceAction = answer.data.action ? { ...answer.data.action, state: 'ready' as const } : undefined
    setMsgs((current) => {
      const next = [...current]
      const last = next[next.length - 1]
      if (last?.role === 'assistant' && !last.content.trim()) next.pop()
      else if (last?.role === 'assistant') return current.map((message, index) => index === current.length - 1 ? { ...message, content: reply, mode: 'chat' as const, commerceAction } : message)
      return [...next, { role: 'assistant', content: reply, mode: 'chat' as const, createdAt: new Date().toISOString(), commerceAction }]
    })
    setSending(false)
    setAgentStreamPhase('idle')
    // Keep it in History so the chat can be resumed.
    let conversationId = coreDashboardConversationRef.current
    if (!conversationId) {
      const created = await createConversation(stripFigmaContext(question) || store.name, undefined, store.id)
      if (created.data) {
        conversationId = created.data.id
        coreDashboardConversationRef.current = conversationId
        setConvId(conversationId)
        setConversations((current) => [created.data!, ...current])
        if (store.id) rememberConversationStore(conversationId, store.id)
      }
    } else if (store.id) {
      const known = conversations.find((conversation) => conversation.id === conversationId)
      if (!known?.store_id) linkConversationStore(conversationId, store.id)
    }
    if (conversationId) {
      await saveMessage(conversationId, 'user', question, 'chat')
      await saveMessage(conversationId, 'assistant', reply, 'chat')
    }
  } catch (error) {
    failed(error instanceof Error && error.message ? 'I could not answer that just now. Please try again.' : 'I could not answer that just now. Please try again.')
  }
}

const quickAnswerContext = () => ({
  firstName: user?.name?.split(' ')[0],
  plan: user?.plan,
  stores: storesLoading ? undefined : storeList.map((store) => ({ name: store.name, live: Boolean(store.dashboardApp) })),
  maxStores: user?.plan === 'premium' ? 3 : 1,
  credits: credits ? { balance: creditsLeft(credits), period: credits.period } : null,
})

const send = async () => {
  const text = input.trim()
  const figma = figmaImport
  // A question never starts a store, and a clear build request is never answered with advice alone.
  const mode = routeMode(text, builderMode, Boolean(pendingAttachment) || coreFiles.length > 0 || Boolean(figma))
  if ((!text && !pendingAttachment && coreFiles.length === 0 && !figma) || sending) return
  if (sendGateRef.current) return
  // Who Seltra is, what it won't do, and plain facts about the merchant's account answer instantly: no model, no
  // credits, no project. This holds in every mode, so asking "who are you" in Build never starts a store.
  const quick = text && !pendingAttachment && coreFiles.length === 0 && !figma
    ? quickAnswer(text, quickAnswerContext())
    : null
  if (quick) {
    const askedAt = new Date().toISOString()
    setInput('')
    setProjectSessionActive(true)
    setMsgs((current) => [...current, { role: 'user', content: text, createdAt: askedAt }, { role: 'assistant', content: quick, mode: 'chat' as const, createdAt: askedAt }])
    if (!activeStore) dispatchWorkbench({ type: 'intent', name: conversationTitle(text), sentence: '' })
    return
  }
  sendGateRef.current = true
  setSendPending(true)
  try {
    if (await blockedBeforeSend(mode)) return
  } finally {
    sendGateRef.current = false
    setSendPending(false)
  }
  // An obvious bad file is refused here, before any "On it" reply or run starts. The typed message stays.
  const quickRefusal = coreFiles.length ? await quickAttachmentRefusal(coreFiles) : undefined
  if (quickRefusal) {
    toast.error(quickRefusal)
    return
  }
  if (queueIfOffline()) return
  discardQueuedPrompt(user?.id, activeStore?.id, text)
  completionTonePlayedForRef.current = ''
  unlockCompletionTone()
  if (pendingAttachment?.uploading) {
    toast.message('Image is still uploading.')
    return
  }
  if (activeStore && pendingAttachment?.error) {
    toast.error(pendingAttachment.error)
    return
  }


  const earlyCorePrompt = withFigmaContext(pendingAttachment?.url
    ? `${text || 'Use this image as visual context for my app.'}\n\nReference image: ${pendingAttachment.url}`
    : text || (pendingAttachment || coreFiles.length ? 'Use the attached files as context for my app.' : ''), figma)
  if (!activeStore && earlyCorePrompt && !projectCreatePromiseRef.current) {
    const name = nameForMode(earlyCorePrompt, mode)
    logAgentTiming('project_create_requested')
    const createPromise = apiFetch<{ store: StoreData }>('/api/v5/seltra/store/core-workspace', {
      method: 'POST', body: JSON.stringify({ name, prompt: earlyCorePrompt, mode: mode }),
    })
    // Start the new project's sandbox the moment the project exists, in parallel with session setup and the
    // first questions, so the workspace connection does not wait for a cold start. Best effort: the connection
    // starts the sandbox itself if this does not reach Core.
    void createPromise.then((result) => {
      const id = result.data?.store?.id
      // A chat is answered without a sandbox, so there is nothing to warm up for it.
      if (!id || mode === 'chat' || warmedProjectsRef.current.has(id)) return
      warmedProjectsRef.current.add(id)
      logAgentTiming('sandbox_warm_requested')
      return new CoreClient(() => getCoreSession(id), () => getCoreSession(id, true)).warm()
    }).catch(() => undefined)
    projectCreatePromiseRef.current = { prompt: earlyCorePrompt, promise: createPromise }
  }

  if (mode !== builderMode) {
    setBuilderMode(mode)
    toast.message(mode === 'chat' ? 'Answering that as a question. Nothing was built.' : 'Switched to Build to make that.', { id: 'mode-routed', duration: 4000 })
  }
  setProjectSessionActive(true)
  agentTimingRef.current = { sentAt: Date.now(), firstNarrationLogged: false }
  logAgentTiming('send', agentTimingRef.current.sentAt)
  const replayRequested = DEV_PREVIEW && new URLSearchParams(window.location.search).get('streamReplay') === '1'
  // Show immediate feedback before workspace checks, file encoding, app
  // recovery, or RPC dispatch can wait on network or runtime startup.
  setSending(true)
  setAgentStreamPhase('submitted')
  setCoreStartupStatus('')
  dispatchWorkbench({ type: 'send', keepSplit: Boolean(corePreviewUrl) })
  if (!replayRequested) beginWorkbenchCapture()
  setCorePreviewError('')
  setCoreQuestionnaireSummary(null)
  setPreviewTipsDismissed(false)

  const corePrompt = withFigmaContext(pendingAttachment?.url
    ? `${text || 'Use this image as visual context for my app.'}\n\nReference image: ${pendingAttachment.url}`
    : text || (pendingAttachment || coreFiles.length ? 'Use the attached files as context for my app.' : ''), figma)
  setInput('')
  setFigmaImport(null)
  clearPendingAttachment()
  const createdAt = new Date().toISOString()
  const attachedImages = coreFiles.filter((file) => file.type.startsWith('image/'))
  const attachments = attachedImages.map((file) => {
    const url = URL.createObjectURL(file)
    coreMessageAttachmentUrlsRef.current.push(url)
    return { type: 'image' as const, name: file.name, url }
  })
  if (pendingAttachment) attachments.push({ type: 'image' as const, name: pendingAttachment.name, url: pendingAttachment.previewUrl })
  if (figma?.file || figma?.previewUrl) {
    const url = figma.file ? URL.createObjectURL(figma.file) : figma.previewUrl!
    if (figma.file) coreMessageAttachmentUrlsRef.current.push(url)
    attachments.push({ type: 'image' as const, name: figma.fileName, url })
  }
  coreReplyRef.current = ''; coreReplyShownOffsetRef.current = 0; corePlanTextRef.current = ''; corePlanSavedRef.current = false
  flushSync(() => setMsgs((current) => {
    coreMessageRef.current = current.length + 1
    return [...current, { role: 'user', content: figma ? withFigmaContext(text, figma) : text || 'Use the attached files as context for my app.', attachments, createdAt }, { role: 'assistant', content: '' }]
  }))
  requestAnimationFrame(() => logAgentTiming('assistant_skeleton_visible'))
  // A short, complete first reply that never quotes (and so never truncates) the user's own prompt.
  // On a project that already exists it is a plain edit: keep the project's name and say so.
  const existingProject = Boolean(coreAppRef.current || activeStore?.dashboardApp)
  const fallbackIntent = () => mode === 'chat'
    ? 'Let me think about that.'
    : mode === 'plan'
    ? 'I’ll put a plan together before changing anything.'
    : existingProject
    ? 'On it. I’ll make that change now.'
    : figma
    ? 'Got your design. I’m getting your workspace ready, then I’ll rebuild it section by section.'
    : 'Got it. I’m getting your workspace ready, then I’ll ask a couple of quick questions so I build exactly what you need.'
  // A follow-up in an open store keeps that store's name; only a brand-new project is named from its first prompt.
  const intent = { name: activeStore?.name ? activeStore.name : nameForMode(corePrompt, mode), intent: fallbackIntent() }
  fastIntentPromiseRef.current = Promise.resolve(intent)
  const intentEvent = { type: 'intent' as const, name: intent.name, sentence: intent.intent }
  captureWorkbenchEvent(intentEvent)
  dispatchWorkbench(intentEvent)
  if (intent.intent) {
    updateCoreAssistantMessage(intent.intent)
    if (!agentTimingRef.current.firstNarrationLogged) {
      agentTimingRef.current.firstNarrationLogged = true
      logAgentTiming('first_narration')
    }
  }
  if (replayRequested) {
    const replayFrames = getWorkbenchReplayFrames() ?? DEV_STREAM_REPLAY
    let buildStartedAt: number | undefined
    await replayWorkbench(replayFrames, async (event) => {
      captureWorkbenchEvent(event)
      dispatchWorkbench(event)
      if (event.type === 'intent') {
        setCoreStartupStatus('')
        updateCoreAssistantMessage(event.sentence)
        logAgentTiming('first_narration')
      } else if (event.type === 'status') {
        setCoreStartupStatus(event.sentence)
      } else if (event.type === 'questionnaire') {
        setCoreQuestionnaire({ requestId: 'replay-question', chatId: -1, questions: [{ id: 'audience', type: 'radio', question: 'Who is this services catalog for?', options: ['Local businesses', 'Growing teams'] }] })
        setAgentStreamPhase('asking')
        setSending(false)
        setCoreStartupStatus('Waiting for answers')
        setPreviewOpen(true)
        setSidebarOpen(false)
      } else if (event.type === 'answer') {
        await new Promise<void>((resolve) => { replayAnswerResolveRef.current = resolve })
        agentTimingRef.current.answeredAt = Date.now()
        logAgentTiming('questionnaire_answered', agentTimingRef.current.answeredAt)
        setCoreQuestionnaire(null)
        setCoreQuestionnaireSummary([{ question: 'Who is this services catalog for?', answer: replayAnswersRef.current.audience || 'Skipped' }])
        setSending(true)
      } else if (event.type === 'plan-ready') {
        setSending(false)
        await new Promise<void>((resolve) => { replayApprovalResolveRef.current = resolve })
        buildStartedAt = Date.now()
      } else if (event.type === 'build-started') {
        setSending(true)
        setAgentStreamPhase('building')
        setCoreStartupStatus('Building your app')
        setPreviewOpen(true)
        setSidebarOpen(false)
        logAgentTiming('build_started', buildStartedAt ?? Date.now())
      } else if (event.type === 'step-started') {
        setCoreStartupStatus(event.title)
      } else if (event.type === 'step-finished') {
        setCoreStartupStatus('')
      } else if (event.type === 'preview-ready') {
        setCorePreviewUrl(event.url)
        setCorePreviewLoaded(true)
        setAgentStreamPhase('ready')
        setCoreStartupStatus('Preview is ready')
        setPreviewOpen(true)
      } else if (event.type === 'finish') {
        setSending(false)
        setAgentStreamPhase('ready')
        setCoreStartupStatus('')
        setMsgs((current) => [...current, { role: 'assistant', content: 'I created a services catalog with tiered pricing and clear contact links. I did not run a browser check; the preview is a replay placeholder.' }])
      }
    })
    return
  }
  // A chat answer is free and read-only, so it never boots a sandbox or starts a run: one quick request to the Backend.
  if (mode === 'chat' && !pendingAttachment && !figma && coreFiles.length === 0) {
    await runChatTurn(corePrompt)
    return
  }
  // The design render goes to the builder as an image, like any attached screenshot.
  const figmaFiles = figma?.file ? await sliceDesignPreview(figma.file, MAX_PROMPT_ATTACHMENTS - coreFiles.length) : []
  if (!activeStore) {
    if (figmaFiles.length) {
      const holder = window as Window & { __seltraBuilderFiles?: File[] }
      holder.__seltraBuilderFiles = [...(holder.__seltraBuilderFiles ?? []), ...figmaFiles]
    }
    await openCoreBuilder({ prompt: corePrompt, mode: mode, autoSubmit: true, optimistic: true })
    return
  }
  await runCorePrompt(corePrompt, mode, activeStore, figmaFiles, false, true)
}

// A message typed while offline is sent once the connection is back (or on the next visit).
const queuedSendRef = useRef(send)
queuedSendRef.current = send
useEffect(() => {
  const flush = () => {
    if (!navigator.onLine || !user?.id) return
    const text = takeQueuedPrompt(user.id, activeStore?.id) ?? (activeStore?.id ? takeQueuedPrompt(user.id, undefined) : null)
    if (!text) return
    toast.dismiss('offline-queued')
    setInput(text)
    setQueuedToSend(text)
  }
  flush()
  window.addEventListener('online', flush)
  return () => window.removeEventListener('online', flush)
}, [user?.id, activeStore?.id])
useEffect(() => {
  if (!queuedToSend || input !== queuedToSend || sending) return
  setQueuedToSend(null)
  void queuedSendRef.current()
}, [queuedToSend, input, sending])

  const resetProjectSurface = () => {
    workAbortRef.current?.abort()
    stoppedRef.current = false
    coreAppRef.current = undefined
    coreChatRef.current = undefined
    coreIntentRef.current = undefined
    coreCompletedIntentRef.current = undefined
    coreDashboardConversationRef.current = undefined
    setMsgs([])
    setInput('')
    setCoreFiles([])
    clearPendingAttachment()
    setConvId(undefined)
    setSending(false)
    setAgentStreamPhase('idle')
    setCoreStartupStatus('')
    setBuildId(null)
    setBuildProgress(null)
    setBuildLaunchStarted(false)
    setBuildConversationId(undefined)
    coreQuestionnaireRef.current = null
    setCoreQuestionnaire(null)
    corePendingInputsRef.current = []
    setCorePendingInputs([])
    setCoreWatchdog(null)
    setCoreGenericEvents([])
    coreTodosRef.current = null
    setCoreTodos(null)
    coreTodoProgressRef.current = undefined
    setCoreTodoOutcomeState(null)
    setCoreBlueprint(null)
    setCoreBlueprintName('')
    coreBlueprintRef.current = null
    previewProbeGenerationRef.current += 1
    previewProbeUrlRef.current = ''
    setCorePreviewLoaded(false)
    setCorePreviewUrl('')
    setCorePreviewError('')
    setPreviewRecoveryError('')
    setResumeProjectAvailable(false)
  }

  // Start the project's sandbox before the click, so reopening a project that went to sleep does not
  // wait for a cold start. Once per project per page load; the gateway call is idempotent and instant.
  const warmedProjectsRef = useRef(new Set<string>())
  const warmStoreSandbox = useCallback((store: StoreData) => {
    const id = store.id
    if (!id || !getToken() || warmedProjectsRef.current.has(id) || coreTenantRef.current === id) return
    // The list holds raw tenants: `dashboardApp` is only attached per card row, so also accept a tenant that has apps.
    if (!store.dashboardApp && !store.apps?.length) return
    warmedProjectsRef.current.add(id)
    void new CoreClient(() => getCoreSession(id), () => getCoreSession(id, true)).warm().catch(() => warmedProjectsRef.current.delete(id))
  }, [])
  // Warm the most recent project in the background shortly after the project list is ready.
  useEffect(() => {
    if (storesLoading || coreWorkspaceOpened || !stores.length) return
    const recentId = readRecentStoreIds()[0]
    const target = stores.find((store) => store.id === recentId || store.slug === recentId) ?? stores[0]
    const idle = (window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback
    const run = () => warmStoreSandbox(target)
    const handle = idle ? idle(run, { timeout: 4000 }) : window.setTimeout(run, 1500)
    return () => { if (!idle) window.clearTimeout(handle) }
  }, [storesLoading, coreWorkspaceOpened, stores, warmStoreSandbox])

  const openStoreProject = (store: StoreData, options: { conversationId?: string } = {}) => {
    rememberRecentStore(store)
    // Coming back to the project that is already loaded (for example from Store or Payments): the thread,
    // plan, preview and runtime connection are all still in memory, so show them as they are. No reset,
    // no replay, no reconnect.
    if (
      activeStore?.id === store.id && coreWorkspaceOpened && projectSessionActive && coreTenantRef.current === store.id
      && coreAppRef.current && (msgs.length > 0 || corePreviewUrl) && !workbenchRestoring
    ) {
      setPreviewOpen(true)
      setTab('home')
      return
    }
    setWorkbenchRestoring(true)
    // An app that was never built has only the starter page to show, so its preview stays shut.
    setPreviewOpen((store.apps ?? []).some((app) => app.version > 0 || Boolean(app.publishedUrl)))
    setCoreWorkspaceOpened(true)
    setProjectSessionActive(true)
    const sameWorkspace = coreTenantRef.current === store.id
    storeContext.setActiveStore(store)
    setTab('home')
    setRev((v) => v + 1)
    resetProjectSurface()
    coreAppRef.current = undefined
    coreChatRef.current = undefined
    // Paint the last known thread immediately (text only, no tokens); the live conversation replaces it.
    const cachedThread = readCache<Array<{ role: 'user' | 'assistant'; content: string; createdAt?: string }>>(cacheKey(`thread:${store.id}`, user?.id), Number.MAX_SAFE_INTEGER)
    if (!options.conversationId && cachedThread && Array.isArray(cachedThread.value) && cachedThread.value.length) setMsgs(cachedThread.value)
    // Where the merchant left off: the store's latest conversation from the database (any device), unless a particular one is opening.
    if (!options.conversationId && store.id) {
      const storeId = store.id
      void (async () => {
        const latest = await apiFetch<Conversation[]>(`/api/v5/conversations?storeId=${encodeURIComponent(storeId)}&limit=1`)
        const conversation = latest.data?.[0]
        if (!conversation || activeStoreRef.current?.id !== storeId || sendingRef.current || coreDashboardConversationRef.current) return
        const records = await apiFetch<MessageRecord[]>(`/api/v5/conversations/${encodeURIComponent(conversation.id)}/messages?order=created_at:asc`)
        if (records.error || activeStoreRef.current?.id !== storeId || sendingRef.current || coreDashboardConversationRef.current) return
        rememberConversationStore(conversation.id, storeId)
        coreDashboardConversationRef.current = conversation.id
        setConvId(conversation.id)
        setMsgs((current) => preferThread(current.filter((message): message is Msg & { role: 'user' | 'assistant' } => message.role === 'user' || message.role === 'assistant'), threadFromRecords(records.data)))
      })().catch(() => undefined)
    }
    try {
      const saved = JSON.parse(localStorage.getItem(`seltra:core:last-app:${store.id}`) ?? 'null') as { appId?: number; chatId?: number } | null
      if (saved?.appId && Number.isSafeInteger(saved.appId)) coreAppRef.current = saved.appId
      if (saved?.chatId && Number.isSafeInteger(saved.chatId)) coreChatRef.current = saved.chatId
      const hasSavedConversation = Boolean(coreAppRef.current && coreChatRef.current)
      if (sameWorkspace && hasSavedConversation) {
        const client = coreClientRef.current
        const runtime = coreRuntimeRef.current
        const chatId = coreChatRef.current
        if (client && runtime && chatId) {
          const savedClient = client
          const savedRuntime = runtime
          const savedAppId = coreAppRef.current
          void savedClient.invoke<{ messages?: Array<{ role: 'user' | 'assistant'; content: string; createdAt?: unknown }> }>('get-chat', [chatId], savedRuntime).then((chat) => {
            if (coreRuntimeRef.current !== savedRuntime || coreChatRef.current !== chatId || !Array.isArray(chat.messages)) return
            const visibleMessages = chat.messages.flatMap((message) => {
              const content = projectCoreConversationMessage(message.role, message.content)
              if (!content) return []
              const normalized = safeISOString(message.createdAt, Date.now())
              if (process.env.NODE_ENV === 'development' && message.createdAt != null && !safeDate(message.createdAt)) {
                console.warn('[builder] Invalid conversation timestamp; using fallback.', { rawTimestamp: message.createdAt })
              }
              return [{ role: message.role, content, createdAt: normalized }]
            })
            setMsgs((current) => adoptRestoredThread(current, visibleMessages))
            coreReplyRef.current = visibleMessages.filter((message) => message.role === 'assistant').at(-1)?.content ?? ''
          }).catch(() => { setWorkbenchRestoring(false); console.warn('[agent-stream] saved conversation restore failed'); toast.error('Seltra could not restore this conversation. Retry from the project.') })
          // Preview startup is independent from agent-run completion. Opening a
          // saved app always attempts to start/restart its sandbox.
          if (!corePreviewUrl) {
            void savedClient.invoke('restart-app', [{ appId: savedAppId }], savedRuntime).catch((error) => {
              console.warn('[builder] Saved preview could not be started automatically.', error)
              setCoreGatewayError('The saved preview could not be restarted. Use Retry preview.')
            })
          }
        }
      }
    } catch (error) {
      setResumeProjectAvailable(false)
      console.warn('[builder] Could not read the saved project pointer.')
    }
  }

  const handleStoreDeleted = (id: string) => {
    const deleted = stores.find((store) => store.id === id || store.slug === id)
    const deletedIds = new Set<string>([id, deleted?.id, deleted?.slug].filter((value): value is string => typeof value === 'string'))
    setStores((current) => current.filter((store) => (!store.id || !deletedIds.has(store.id)) && (!store.slug || !deletedIds.has(store.slug))))
    localStorage.setItem('seltra:recent_store_ids', JSON.stringify(readRecentStoreIds().filter((recentId) => !deletedIds.has(recentId))))
    if (deleted?.id) {
      localStorage.removeItem(`seltra:core:last-app:${deleted.id}`)
      localStorage.removeItem(`seltra:core:blueprint-approved:${deleted.id}`)
    }
    if (activeStore && (Boolean(activeStore.id && deletedIds.has(activeStore.id)) || Boolean(activeStore.slug && deletedIds.has(activeStore.slug)))) {
      resetProjectSurface()
      setCoreWorkspaceOpened(false)
      setProjectSessionActive(false)
      storeContext.setActiveStore(null)
      setTab('home')
      setSidebarOpen(true)
    }
  }

  const leaveChat = () => {
    resetProjectSurface()
    setCoreWorkspaceOpened(false)
    setProjectSessionActive(false)
    setResumeProjectAvailable(false)
    setPreviewOpen(false)
    setMobileView('chat')
    setTab('home')
  }

  const newStore = async () => {
    const limitCheck = await apiFetch<{ allowed: boolean; reason?: string; currentStoreCount?: number; maxStores?: number; plan?: 'free' | 'premium' }>('/api/v5/seltra/store/check-limit')
    if (limitCheck.error || !limitCheck.data) {
      toast.error(limitCheck.error || 'Could not check your project limit. Please try again.')
      return
    }
    if (!limitCheck.data.allowed) {
      setProjectLimitInfo(limitCheck.data ?? {})
      setProjectLimitOpen(true)
      return
    }
    resetProjectSurface()
    setCoreWorkspaceOpened(false)
    setProjectSessionActive(false)
    storeContext.setActiveStore(null)
    setRev((v) => v + 1)
    setTab('home')
    setSidebarOpen(true)
  }

  // A prompt typed on the home screen always starts a NEW project. The last project stays "active" in the background
  // (restored after a reload, or left over when a project is closed); sending into it would silently rewrite that project.
  const homeSendPendingRef = useRef(false)
  const sendRef = useRef<() => Promise<void>>(async () => undefined)
  sendRef.current = send
  // A chat question asked from home while at the project limit: once that project has opened, put the question back in
  // the composer and send it there as a chat turn.
  const chatIntoProjectRef = useRef<{ storeId: string; text: string } | null>(null)
  useEffect(() => {
    const pending = chatIntoProjectRef.current
    if (!pending || activeStore?.id !== pending.storeId || workbenchRestoring) return
    chatIntoProjectRef.current = null
    setBuilderMode('chat')
    setInput(pending.text)
    // send() reads the composer from the next render and uses flushSync, which React forbids inside an effect.
    window.setTimeout(() => { void sendRef.current() }, 60)
  }, [activeStore?.id, workbenchRestoring])
  const sendFromHome = async () => {
    if (sending) { await send(); return }
    if (sendGateRef.current || queueIfOffline()) return
    // "Who made you?" and plain account facts are answered on the spot. They never start or open a project, so the
    // project limit is not in their way, and the question must not be carried into the project the user already has.
    const typed = input.trim()
    if (typed && !pendingAttachment && coreFiles.length === 0 && !figmaImport && quickAnswer(typed, quickAnswerContext())) {
      if (!activeStore) { await send(); return }
      coreAppRef.current = undefined
      coreChatRef.current = undefined
      coreIntentRef.current = undefined
      coreCompletedIntentRef.current = undefined
      coreDashboardConversationRef.current = undefined
      setConvId(undefined)
      homeSendPendingRef.current = true
      storeContext.setActiveStore(null)
      return
    }
    setSendPending(true)
    const limitCheck = await apiFetch<{ allowed: boolean; reason?: string; currentStoreCount?: number; maxStores?: number; plan?: 'free' | 'premium' }>('/api/v5/seltra/store/check-limit').finally(() => setSendPending(false))
    if (limitCheck.error || !limitCheck.data) { toast.error(limitCheck.error || 'Could not check your project limit. Please try again.'); return }
    if (!limitCheck.data.allowed) {
      // Free plan: a prompt never starts another project. Take the user to the project they already have and say why.
      const existing = (activeStore && stores.find((s) => s.id === activeStore.id)) || activeStore || stores[0]
      if (limitCheck.data.plan !== 'premium' && existing) {
        // Chat starts no project: a question about the store ("who buys from me most?") goes to the project the user
        // already has, as long as there are credits. Only a new build or plan is held back by the project limit.
        const question = input.trim()
        if (routeMode(question, builderMode, Boolean(pendingAttachment) || coreFiles.length > 0 || Boolean(figmaImport)) === 'chat' && question && existing.id) {
          chatIntoProjectRef.current = { storeId: existing.id, text: question }
          toast.message(`Asking Seltra about ${existing.name || 'your store'}.`)
          openStoreProject(existing as StoreData)
          return
        }
        toast.error('Your Free plan includes 1 project, so you are not eligible to start another. Upgrade to Pro for up to 3. Opening your existing project.')
        openStoreProject(existing as StoreData)
        return
      }
      setProjectLimitInfo(limitCheck.data ?? {}); setProjectLimitOpen(true); return
    }
    if (!activeStore) { await send(); return }
    coreAppRef.current = undefined
    coreChatRef.current = undefined
    coreIntentRef.current = undefined
    coreCompletedIntentRef.current = undefined
    coreDashboardConversationRef.current = undefined
    setConvId(undefined)
    homeSendPendingRef.current = true
    storeContext.setActiveStore(null)
  }
  useEffect(() => {
    if (!homeSendPendingRef.current || activeStore) return
    homeSendPendingRef.current = false
    // send() uses flushSync, which React forbids inside an effect: hand it to the next task.
    window.setTimeout(() => { void sendRef.current() }, 0)
  }, [activeStore])

  const performSignOut = () => { clearAuth(); clearDashboardCache(); clearTabData(); setCoreWorkspaceOpened(false); setProjectSessionActive(false); storeContext.setActiveStore(null); router.push('/auth') }
  // Every Log out button asks first.
  const [logoutOpen, setLogoutOpen] = useState(false)
  const signOut = () => setLogoutOpen(true)

  const storeTitle = workbench.projectName ?? activeStore?.name ?? 'New project'
  const streamAppName = (workflowBlueprint ?? coreBlueprint)?.appName || storeTitle
  const runMeta = useRunMeta({ events: workflowEvents, active: sending, appName: streamAppName })
  // Phone: when a build that changed the app ends cleanly, the finished app takes the screen, whichever path reported
  // the end (live stream, reconnect or recovery). Desktop shows chat and preview side by side, so this changes nothing there.
  const phoneBuildEndRef = useRef(false)
  useEffect(() => {
    const ended = phoneBuildEndRef.current && !sending
    phoneBuildEndRef.current = sending
    if (!ended || runMeta.failure || runMeta.interrupted) return
    if (coreLastPromptRef.current?.mode !== 'build' || !coreAppSourceWrittenRef.current || !corePreviewUrl) return
    setPreviewOpen(true)
    if (isPhone()) phoneTransition(() => setMobileView((view) => view === 'store' ? view : 'store'), 'forward')
  }, [sending, runMeta.failure, runMeta.interrupted, corePreviewUrl])
  // A failure restored from an earlier session is only worth showing while the app is actually broken. When the saved
  // app opens and draws something, the old "build stopped" card is noise: it stays only for a run started on this screen.
  const [verifiedPreviewUrl, setVerifiedPreviewUrl] = useState('')
  const verifyAttemptRef = useRef('')
  const restoredFailureShown = Boolean(runMeta.failure || runMeta.previewFailure) && Boolean(runMeta.runId) && localRunProjectRef.current?.runId !== runMeta.runId
  useEffect(() => {
    if (!restoredFailureShown || sending || !corePreviewLoaded || !corePreviewUrl || verifiedPreviewUrl === corePreviewUrl || verifyAttemptRef.current === corePreviewUrl) return
    const url = corePreviewUrl
    verifyAttemptRef.current = url
    let done = false
    const cancel = captureHeroAtDesktopWidth(url, (dataUrl) => {
      void isBlankCapture(dataUrl).then((blank) => {
        done = true
        if (!blank) setVerifiedPreviewUrl(url)
      })
    })
    return () => { cancel(); if (!done) verifyAttemptRef.current = '' }
  }, [restoredFailureShown, sending, corePreviewLoaded, corePreviewUrl, verifiedPreviewUrl])
  const appDrawsFine = restoredFailureShown && !sending && Boolean(corePreviewUrl) && verifiedPreviewUrl === corePreviewUrl
  const noticeMeta = appDrawsFine ? { ...runMeta, failure: undefined, previewFailure: undefined } : runMeta
  const [runUsage, setRunUsage] = useState<{ runId: string; credits: number; imageCredits: number } | null>(null)
  useEffect(() => {
    if (!workflowRunId || sending) return
    let cancelled = false
    void apiFetch<{ credits: number; imageCredits: number }>(`/api/v5/runs/${encodeURIComponent(workflowRunId)}/usage`, { cache: 'no-store' }).then(({ data }) => {
      if (!cancelled && data && typeof data.credits === 'number') setRunUsage({ runId: workflowRunId, credits: data.credits, imageCredits: data.imageCredits ?? 0 })
    })
    return () => { cancelled = true }
  }, [workflowRunId, sending])
  const streamMeta: StreamMeta = { elapsedSeconds: runMeta.elapsedSeconds || undefined, credits: runUsage?.runId === workflowRunId ? runUsage.credits : undefined, imageCredits: runUsage?.runId === workflowRunId ? runUsage.imageCredits : undefined, runId: workflowRunId }
  const latestAssistantContent = msgs.findLast((message) => message.role === 'assistant')?.content ?? ''
  const awaitingUser = Boolean(coreBlueprint || coreQuestionnaire)
  const buildingFromDesign = isDesignBuildPrompt(msgs.findLast((message) => message.role === 'user')?.content ?? '')
  const liveStatus = useMemo(() => {
    if (!sending || awaitingUser) return null
    const reply = parseMessage(latestAssistantContent) as RawBlock[]
    // This turn's image grid is a message of its own, just before the reply.
    const turn = msgs.slice(msgs.findLastIndex((message) => message.role === 'user') + 1)
    const images = turn.flatMap((message) => parseMessage(message.content) as RawBlock[]).filter((block): block is Extract<RawBlock, { kind: 'asset' }> => block.kind === 'asset')
    const replyStarted = reply.some((block) => block.kind === 'tool' || (block.kind === 'text' && block.content.trim()))
    return imageStepStatus(images, replyStarted) ?? planStream(reply, { running: true, fromDesign: buildingFromDesign }).live ?? 'Thinking…'
  }, [sending, awaitingUser, latestAssistantContent, buildingFromDesign, msgs])
  const runFailed = Boolean(runMeta.failure) || runMeta.interrupted
  // The mode of the newest reply: a Plan or Chat reply changed nothing, so nothing it says counts as a build.
  const latestReplyMode = msgs.findLast((message) => message.role === 'assistant')?.mode ?? coreLastPromptRef.current?.mode
  const latestReplyIsBuild = latestReplyMode !== 'plan' && latestReplyMode !== 'chat'
  // A build round that only asked questions wrote nothing: it is not a finished build, so it must not reveal the
  // starter or turn on Publish. A finished build has stopped and has written the store.
  const latestReplyWrote = /<dyad-(?:write|search-replace|edit)\s/.test(latestAssistantContent)
  const buildRunComplete = runMeta.complete && latestReplyIsBuild && !sending && !awaitingUser && latestReplyWrote
  const finishedChips = useMemo(() => {
    if (sending || awaitingUser || !latestAssistantContent.trim() || !latestReplyIsBuild) return []
    // A reply that shows an error and changed nothing counts as failed too, e.g. a chat reopened without its run.
    const stream = planStream(parseMessage(latestAssistantContent) as RawBlock[], { running: false })
    const failed = runFailed || (!stream.changedApp && stream.items.some((item) => item.kind === 'error'))
    return suggestionChips(latestAssistantContent, { failed })
  }, [sending, awaitingUser, latestAssistantContent, runFailed, latestReplyIsBuild])
  // Projects whose first runnable version has already appeared (or that were reopened): the preview never waits again.
  const firstVersionSeenRef = useRef(new Set<string>())
  const appBuiltRef = useRef(new Set<string>())
  // Where the run's event list stood when the first page was written; a preview.ready after that means the app has reloaded with it.
  const firstVersionWriteBaselineRef = useRef(new Map<string, number>())
  const [scrolledUp, setScrolledUp] = useState(false)
  const [ratings, setRatings] = useState<Record<string, 'up' | 'down'>>({})
  useEffect(() => {
    try { setRatings(JSON.parse(localStorage.getItem(`seltra:feedback:${activeStore?.id ?? ''}`) ?? '{}') as Record<string, 'up' | 'down'>) } catch { setRatings({}) }
  }, [activeStore?.id])
  const setCommerceActionState = useCallback((index: number, patch: Partial<CommerceAction>) => {
    setMsgs((current) => current.map((message, position) => position === index && message.commerceAction ? { ...message, commerceAction: { ...message.commerceAction, ...patch } } : message))
  }, [])

  // The merchant tapped Confirm on an invoice or customer-message card: only now does the server send anything.
  const confirmCommerceAction = useCallback(async (index: number) => {
    const action = msgs[index]?.commerceAction
    if (!action || action.state === 'sending' || action.state === 'done') return
    setCommerceActionState(index, { state: 'sending', error: undefined })
    const result = await apiFetch<{ reply: string }>('/api/v5/seltra/agent/commerce/confirm', { method: 'POST', body: JSON.stringify({ token: action.token }) })
    if (!result.data?.reply) {
      const expired = result.status === 400
      setCommerceActionState(index, { state: 'ready', error: expired ? (result.error || 'This request has expired. Ask me again and I will prepare it fresh.') : result.status === 409 ? 'This is already being sent.' : 'It could not be sent just now. Nothing was lost; you can try again.' })
      return
    }
    const reply = result.data.reply
    setCommerceActionState(index, { state: 'done' })
    setMsgs((current) => [...current, { role: 'assistant', content: reply, mode: 'chat' as const, createdAt: new Date().toISOString() }])
  }, [msgs, setCommerceActionState])

  const rateMessage = useCallback((messageKey: string, value: 'up' | 'down' | null) => {
    setRatings((current) => {
      const next = { ...current }
      if (value) next[messageKey] = value
      else delete next[messageKey]
      try { localStorage.setItem(`seltra:feedback:${activeStore?.id ?? ''}`, JSON.stringify(next)) } catch { /* the rating still shows for this visit */ }
      return next
    })
    if (workflowRunId) void apiFetch(`/api/v5/runs/${encodeURIComponent(workflowRunId)}/feedback`, { method: 'POST', body: JSON.stringify({ messageKey, rating: value }) })
  }, [activeStore?.id, workflowRunId])
  const handleBuildPreview = useCallback((store?: StoreData | null) => {
    setBuildLaunchStarted(true)
    if (!store) return
    setCoreWorkspaceOpened(true)
    setProjectSessionActive(true)
    storeContext.setActiveStore(store)
    setStores((prev) => [store, ...prev.filter((item) => item.id !== store.id && item.slug !== store.slug)])
    setRev((v) => v + 1)
  }, [])

  const handleBuildLaunchStart = useCallback(() => {
    setBuildLaunchStarted(true)
  }, [])

  const handleBuildDone = useCallback(async (store?: StoreData | null) => {
    if (stoppedRef.current) return
    setBuildLaunchStarted(true)
    let confirmedStore = store ?? null
    const hasGeneratedAssets = (candidate?: StoreData | null) =>
      Boolean(candidate?.manifest && candidate.heroSource && candidate.navSource)

    for (let attempt = 0; attempt < 6 && !hasGeneratedAssets(confirmedStore); attempt++) {
      if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 500 * attempt))
      try {
        const { data } = await apiFetch<StoreData[]>('/api/v5/seltra/store')
        const list = data ?? []
        const match = confirmedStore
          ? list.find((item) => item.id === confirmedStore!.id || item.slug === confirmedStore!.slug)
          : list[0]
        if (hasGeneratedAssets(match)) confirmedStore = match ?? null
        else if (match && !confirmedStore) confirmedStore = match
      } catch {
        // retry until generated assets are visible or we run out of attempts.
      }
    }

    if (stoppedRef.current) return

    if (confirmedStore) {
      storeContext.setActiveStore(confirmedStore)
      setStores((prev) => [confirmedStore!, ...prev.filter((item) => item.id !== confirmedStore!.id && item.slug !== confirmedStore!.slug)])
    }

    setRev((v) => v + 1)
    const reply = buildFeedback(confirmedStore)
    setMsgs((prev) => [...prev, { role: 'assistant', content: reply }])
    await saveMessage(buildConversationId ?? convId, 'assistant', reply, 'build')
    setSending(false)
    setBuildId(null)
    setBuildLaunchStarted(false)
    setBuildConversationId(undefined)
    notifyWhenBackgrounded('Build complete', `${confirmedStore?.name ?? 'Your project'} is ready to preview.`, 'notifyChat')
    void loadStores()
  }, [buildConversationId, convId, user?.id])

  const handleBuildError = useCallback((message: string) => {
    if (stoppedRef.current) return
    setSending(false)
    setBuildId(null)
    setBuildLaunchStarted(false)
    setBuildConversationId(undefined)
    setBuildProgress({
      phase: 'error',
      cardTitle: 'Application build failed',
      previewLabel: 'Build failed',
      images: [],
      galleryTitle: '',
      detail: message || 'The build failed before the storefront was ready.',
    })
  }, [])

  const retryBuild = useCallback(() => {
    const request = buildRequestRef.current
    if (!request) return
    const signal = armWork()
    setSending(true)
    void beginBuild(request.prompt, request.conversationId, request.answers, signal)
  }, [armWork, beginBuild])

  // ── Shared attach handler for the agent panel (with Cloudinary upload) ──
const handleAgentAttach = async (f: File) => {
  const previewUrl = URL.createObjectURL(f)
  const localAttachment: PendingAttachment = {
    type: 'image',
    name: f.name,
    previewUrl,
    uploading: Boolean(activeStore),
  }

  setPendingAttachment((current) => {
    revokeAttachmentPreview(current)
    return localAttachment
  })

  if (!activeStore) return

  const url = await uploadImageToCloudinary(f, activeStore.id ?? activeStore.slug)
  setPendingAttachment((current) => {
    if (current?.previewUrl !== previewUrl) return current
    if (!url) return { ...current, uploading: false, error: "Couldn't upload the image. Try again." }
    return { ...current, url, uploading: false, error: undefined }
  })
  if (!url) toast.error("Couldn't upload the image. Try again.")
}

  const showAgentHome = !projectSessionActive && !sending && !buildId && !resumeProjectAvailable
  const sidebarProps: SidebarSharedProps = {
    user,
    credits,
    onUpgrade: () => setTab('billing'),
    tab,
    setTab: (next) => {
      if (next === 'home' && !sending && !buildId) {
        setCoreWorkspaceOpened(false)
        setProjectSessionActive(false)
        setResumeProjectAvailable(false)
      }
      setTab(next)
    },
    onSignOut: signOut,
    onNewStore: newStore,
    open: sidebarOpen,
    onToggle: () => setSidebarOpen((p) => !p),
    conversations,
    activeConversationId: convId,
    onLoadConversation: loadConversationMessages,
    onDeleteConversation: deleteConversation,
    showCollapseControl: tab !== 'home' || showAgentHome,
    workbenchActive: tab === 'home' && !showAgentHome,
  }

  useEffect(() => {
    if (!buildId) return
    setBuildProgress({
      phase: 'planning',
      cardTitle: 'Planning your store...',
      previewLabel: 'Planning your storefront',
      images: [],
      galleryTitle: '',
    })
  }, [buildId])
  useEffect(() => {
    if (tab === 'home' && !showAgentHome) setSidebarOpen(false)
  }, [tab, showAgentHome])

  const chatTitle = workbench.projectName || activeStore?.name || 'New project'
  // runCorePrompt inserts an empty assistant row before Core starts streaming.
  // Treating that placeholder as visible hid the waiting/status card, leaving
  // the user with an empty response area while Core was still starting.
  const activeAssistantVisible = typeof coreMessageRef.current === 'number'
    && msgs[coreMessageRef.current]?.role === 'assistant'
    && Boolean(msgs[coreMessageRef.current]?.content.trim())
  const activeTodos = coreTodos && coreTodos.chatId === coreChatRef.current ? coreTodos.todos : []
  const activeTodoOutcome = coreTodoOutcomeState && coreTodoOutcomeState.chatId === coreChatRef.current
    ? coreTodoOutcomeState.outcome
    : 'running'
  // After a reload the in-memory last prompt is gone, so Retry and Continue used to do nothing. Fall back to the last thing the merchant asked for in this conversation.
  const lastPromptToRetry = (): { text: string; mode: 'build' | 'plan' | 'chat'; store: StoreData } | null => {
    const last = coreLastPromptRef.current
    if (last?.store) return { text: last.text, mode: last.mode, store: last.store }
    const text = msgs.findLast((message) => message.role === 'user')?.content
    if (!activeStore || typeof text !== 'string' || !text.trim()) return null
    return { text, mode: 'build', store: activeStore }
  }
  const retryCoreTodoRun = () => {
    const last = lastPromptToRetry()
    if (last) void runCorePrompt(last.text, last.mode, last.store, [], false, true)
  }
  const storeHref = corePreviewUrl

  useEffect(() => {
    if (DEV_PREVIEW) {
      const preview = new URLSearchParams(window.location.search).get('connection')
      if (preview === 'offline' || preview === 'reconnecting') {
        reconnectSource.current = 'stream'
        setLink(preview)
      }
    }
    const goOffline = () => {
      browserOffline.current = true
      setLink('offline')
    }
    const goOnline = () => {
      browserOffline.current = false
      reconnectSource.current = 'browser'
      setLink('reconnecting')
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      browserOffline.current = true
      setLink('offline')
    }
    window.addEventListener('offline', goOffline)
    window.addEventListener('online', goOnline)
    return () => {
      window.removeEventListener('offline', goOffline)
      window.removeEventListener('online', goOnline)
    }
  }, [setLink])

  useEffect(() => {
    if (connection !== 'reconnecting' || reconnectSource.current !== 'browser') return
    const timer = window.setTimeout(() => {
      setLink(navigator.onLine ? 'online' : 'offline')
    }, 1400)
    return () => window.clearTimeout(timer)
  }, [connection, setLink])

  const dismissConnection = useCallback(() => {
    if (!DEV_PREVIEW) {
      setPillDismissed(true)
      return
    }
    const params = new URLSearchParams(window.location.search)
    if (params.get('connection') === 'offline' || params.get('connection') === 'reconnecting') {
      params.delete('connection')
      const query = params.toString()
      window.history.replaceState(null, '', `${window.location.pathname}${query ? `?${query}` : ''}`)
      setLink('online')
      return
    }
    setPillDismissed(true)
  }, [setLink])

  const deleteStoreAppsFromCore = async (tenantId: string): Promise<string> => {
    const fallbackTraceId = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`
    const appsResult = await apiFetch<Array<{ coreAppId: number }>>(
      `/api/v5/builder/apps?tenantId=${encodeURIComponent(tenantId)}`,
    )
    if (appsResult.error) throw new Error(appsResult.error)
    const appIds = [...new Set((appsResult.data ?? []).map((app) => app.coreAppId).filter(Number.isSafeInteger))]
    if (appIds.length === 0) return coreClientRef.current?.traceId ?? fallbackTraceId

    let client = coreClientRef.current
    let runtimeId = coreTenantRef.current === tenantId ? coreRuntimeRef.current : undefined
    let temporaryEvents: CoreEvents | undefined

    if (!client || coreTenantRef.current !== tenantId || !runtimeId) {
      const getSession = async (): Promise<CoreSession> => {
        const result = await apiFetch<CoreSession>('/api/v5/builder/session', {
          method: 'POST', body: JSON.stringify({ tenantId }),
        })
        if (!result.data) throw new Error(result.error || 'Could not connect to Seltra Core for this store.')
        return result.data
      }
      client = new CoreClient(getSession, getSession)
      runtimeId = await new Promise<string>((resolve, reject) => {
        let settled = false
        const timeout = window.setTimeout(() => {
          if (settled) return
          settled = true
          temporaryEvents?.close()
          reject(new Error('Seltra Core did not connect to this store in time. The store was not deleted. Try again when the builder is connected.'))
        }, 30_000)
        temporaryEvents = new CoreEvents(client!, (frame) => {
          if (frame.channel !== 'web:session' || settled) return
          const id = (frame.payload as { id?: string } | null)?.id
          if (!id) return
          settled = true
          window.clearTimeout(timeout)
          resolve(id)
        }, () => undefined, (message) => {
          if (!settled) {
            settled = true
            window.clearTimeout(timeout)
            reject(new Error(message || 'Could not connect to Seltra Core.'))
          }
        })
        temporaryEvents.connect()
      })
    }
    if (!client || !runtimeId) throw new Error('Seltra Core is not connected to this store. The store was not deleted.')

    try {
      const runtimeApps = await client.invoke<{ apps?: Array<{ id: number }> }>('list-apps', [], runtimeId)
      const existingIds = new Set((runtimeApps.apps ?? []).map((app) => app.id))
      for (const appId of appIds) {
        // A stale database mapping is already absent from disk; do not let it
        // block removal of the remaining apps or the store record.
        if (!existingIds.has(appId)) continue
        await client.invoke('delete-app', [{ appId }], runtimeId)
      }
    } finally {
      temporaryEvents?.close()
    }
    return client.traceId
  }

  const submitFigmaImport = async (url: string) => {
    // Opened right here, in the click, so the browser does not block it.
    const popup = figmaConnected === false ? openFigmaPopup() : null
    setFigmaImporting(true)
    try {
      if (figmaConnected === false) {
        const controller = new AbortController()
        figmaWaitRef.current = controller
        setFigmaWaiting(true)
        const result = await connectFigma(popup, apiFetch, { signal: controller.signal })
        setFigmaWaiting(false)
        figmaWaitRef.current = null
        if (result === 'blocked') { toast.error('Allow pop-ups for Seltra, then click Connect Figma again.'); return }
        if (result === 'unavailable') { toast.error('Figma import is not available right now. You can attach a PNG of the frame instead.'); return }
        if (result !== 'connected') return
        setFigmaConnected(true)
      }
      const imported = await openCoreBuilder({ prompt: input, mode: builderMode, option: 'figma', figmaUrl: url })
      if (imported) {
        setFigmaDialogOpen(false)
        setFigmaUrl('')
      }
    } finally {
      setFigmaImporting(false)
    }
  }

  // Hooks must run on every render, so this one lives above the `tab !== 'home'` early return below. Declared
  // after it, React saw fewer hooks on every non-Home tab and crashed with "Rendered fewer hooks than expected".
  const revealedPreviewProjectsRef = useRef(new Set<string>())
  // Last-known-good preview: the newest saved version that built, served by Core straight from R2. Shown at once when a
  // merchant opens a project, while the sandbox wakes (or is recreated) and the live preview starts; replaced by the
  // live preview the moment it is on screen. It never wakes a sandbox and is read-only.
  const [lastGoodPreview, setLastGoodPreview] = useState<{ storeId: string; url: string; sourceSha: string; createdAt: string } | null>(null)
  const lastGoodAppId = activeStore?.dashboardApp?.coreAppId ?? activeStore?.apps?.[0]?.coreAppId
  useEffect(() => {
    const storeId = activeStore?.id
    const coreUrl = process.env.NEXT_PUBLIC_CORE_URL?.replace(/\/$/, '').replace('//localhost', '//127.0.0.1')
    if (!storeId || !lastGoodAppId || !coreUrl || !getToken()) return
    let cancelled = false
    const startedAt = performance.now()
    void (async () => {
      try {
        const session = await getCoreSession(storeId)
        const response = await fetch(`${coreUrl}/api/preview/last-good?appId=${encodeURIComponent(String(lastGoodAppId))}`, { headers: { authorization: `Bearer ${session.coreToken}` }, cache: 'no-store', signal: AbortSignal.timeout(8_000) })
        const body = await response.json().catch(() => null) as { available?: boolean; url?: string; sourceSha?: string; createdAt?: string } | null
        if (cancelled || !response.ok || !body?.available || !body.url) return
        setLastGoodPreview({ storeId, url: body.url, sourceSha: body.sourceSha ?? '', createdAt: body.createdAt ?? '' })
        console.info(JSON.stringify({ event: 'core_project_phase', projectId: storeId, phase: 'last-good preview available', durationMs: Math.round(performance.now() - startedAt) }))
      } catch {
        /* the live preview still comes; this is only a head start */
      }
    })()
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeStore?.id, lastGoodAppId])

  // Fill the store's pages quietly shortly after the dashboard opens, so the first visit to each is already drawn.
  const preloadStoreId = storeIdOf(activeStore)
  // Links inside notifications and suggestions open a page without being wired through every component between.
  useEffect(() => {
    const onNavigate = (event: Event) => {
      const next = (event as CustomEvent<{ tab?: string }>).detail?.tab
      if (next) setTab(next)
    }
    window.addEventListener(DASHBOARD_NAVIGATE_EVENT, onNavigate)
    return () => window.removeEventListener(DASHBOARD_NAVIGATE_EVENT, onNavigate)
  }, [])
  useEffect(() => {
    if (!preloadStoreId || !getToken() || sending) return
    let cancelled = false
    const timer = window.setTimeout(() => {
      setTabDataScope(getUser()?.id as string | undefined)
      void prefetchTabData([
        insightsPath(preloadStoreId, '12m')!, tabPaths.orders(preloadStoreId, 1, 5), tabPaths.orders(preloadStoreId, 1, 8),
        tabPaths.products(preloadStoreId, 1, 9), tabPaths.products(preloadStoreId, 1, 500),
        insightsPath(preloadStoreId, '7d')!, tabPaths.sales(preloadStoreId, 1, '7d'), tabPaths.ledger(preloadStoreId, 1),
        tabPaths.invoices(preloadStoreId, 1), insightsPath(preloadStoreId, '30d')!, tabPaths.visits(preloadStoreId, 30),
      ], apiFetch, () => cancelled)
    }, 1_500)
    return () => { cancelled = true; window.clearTimeout(timer) }
  }, [preloadStoreId, sending])

  if (tab !== 'home') {
    return (
      <DashboardFrame
        sidebarProps={sidebarProps}
        mobileOpen={mobileSidebar}
        setMobileOpen={setMobileSidebar}
        connection={connection}
        pillDismissed={pillDismissed}
        onDismissConnection={dismissConnection}
        chatSkeleton={false}
        busy={sending}
        streamDown={streamDown}
      >
        <main className="dash-canvas relative flex h-dvh min-h-0 min-w-0 w-full flex-1 flex-col overflow-hidden lg:h-[calc(100dvh-1rem)] lg:min-h-[calc(100dvh-1rem)]">
          {tab !== 'history' && tab !== 'library' && (
            <DashboardTopBar
              user={user}
              activeStore={activeStore}
              sidebarOpen={sidebarOpen}
              runActive={sending}
              onToggleSidebar={() => setSidebarOpen((p) => !p)}
              onMenu={() => setMobileSidebar(true)}
              onOpenSettings={() => setTab('settings')}
              onOpenHelp={() => setTab('help')}
              onSignOut={signOut}
            />
          )}
          {tab === 'history' ? (
            <MobileHistoryScreen
              conversations={conversations}
              onOpen={(conversation) => { void loadConversationMessages(conversation) }}
              onDelete={(conversationId) => { void deleteConversation(conversationId) }}
              onNew={() => sidebarProps.setTab('home')}
              onMenu={() => setMobileSidebar(true)}
            />
          ) : tab === 'library' ? (
            <MobileStoresScreen
              stores={storeList}
              owner={user?.name || 'You'}
              onOpen={openStoreProject}
              onNew={newStore}
              onMenu={() => setMobileSidebar(true)}
            />
          ) : (
          <TabContent
            tab={tab} activeStore={activeStore} stores={storeList}
            onSelectStore={openStoreProject}
            onStoreDeleted={handleStoreDeleted}
            deleteStoreAppsFromCore={deleteStoreAppsFromCore}
            onStoreUpdated={(store) => {
              storeContext.setActiveStore(store)
              setStores((current) => current.map((item) => item.id === store.id ? store : item))
            }}
            reloadStores={loadStores} user={user}
            onProfileUpdated={(name) => {
              setUser((current) => current ? { ...current, name } : current)
              try {
                const stored = JSON.parse(localStorage.getItem('seltra:user') ?? '{}') as Record<string, unknown>
                const metadata = (stored.user_metadata && typeof stored.user_metadata === 'object' ? stored.user_metadata : {}) as Record<string, unknown>
                localStorage.setItem('seltra:user', JSON.stringify({ ...stored, name, user_metadata: { ...metadata, name, full_name: name } }))
              } catch {
                toast.error('Profile saved, but the local display cache could not be refreshed.')
              }
            }}
            onPreferencesUpdated={(preferences) => setUser((current) => current ? { ...current, preferences } : current)}
            onUpgradePro={() => setBillingPlansOpen(true)}
            sessions={activeSessions}
            sessionsLoading={activeSessionsLoading}
            onSessionsUpdated={setActiveSessions}
            credits={credits}
            merchantProfile={merchantProfile}
            coreSettingsApi={coreSettingsApi}
            onNavigate={setTab}
            onCloseSettings={() => sidebarProps.setTab('home')}
          />
          )}
          {(tab === 'history' || tab === 'library') && <MobileDock tab={tab} onChange={(next) => sidebarProps.setTab(next)} />}
        </main>
        <FigmaImportDialog open={figmaDialogOpen} value={figmaUrl} onChange={setFigmaUrl} busy={figmaImporting} needsConnect={figmaConnected === false} waiting={figmaWaiting} onCancelWait={() => figmaWaitRef.current?.abort()} onClose={() => setFigmaDialogOpen(false)} onSubmit={submitFigmaImport} />
        <LogoutConfirm open={logoutOpen} onCancel={() => setLogoutOpen(false)} onConfirm={performSignOut} warning={sending ? 'A build is running and will stop updating here.' : undefined} />
        <AnimatePresence>{projectLimitOpen && <ProjectLimitDialog open info={projectLimitInfo} onClose={() => setProjectLimitOpen(false)} onUpgrade={() => { setProjectLimitOpen(false); setTab('billing') }} />}</AnimatePresence>
        <AnimatePresence>{billingPlansOpen && <BillingPlansModal plan={user?.plan ?? 'free'} credits={credits} onClose={() => setBillingPlansOpen(false)} />}</AnimatePresence>
      </DashboardFrame>
    )
  }

  const structuredWorkflow = Boolean(activeStore && coreLastPromptRef.current?.mode === 'build' && (sending || workflowRunId))
  // The first build of a project renders its preview in the background and reveals it only when the run is
  // finished. Later edits keep the finished app on screen with the "Applying changes" pill.
  // The starter ("Welcome to Your New App") must never be shown to the merchant: while the first build runs, the tips surface
  // stays on screen and the app is revealed only after the preview has reloaded with the first written version
  // (a preview.ready event after that write), or when the run ends.
  const firstBuildProjectKey = activeStore?.id ?? ''
  const firstWriteBaseline = firstBuildProjectKey ? firstVersionWriteBaselineRef.current.get(firstBuildProjectKey) : undefined
  // `version` stays 0 on many apps that were built and even published, so it cannot be the only sign of an existing
  // app: without the others every follow-up edit was treated as a first build and covered the preview with tips.
  const projectApp = activeStore?.dashboardApp ?? activeStore?.apps?.[0]
  const projectHasApp = Boolean(
    (projectApp?.version ?? 0) > 0 || projectApp?.publishedUrl || projectApp?.heroSnapshotUrl || activeStore?.heroSnapshotUrl
    // A run already finished on this project in this session (its first build, or a restore): every later run is an
    // edit. Checking "not sending" instead stopped working the moment the follow-up edit started.
    || (firstBuildProjectKey && appBuiltRef.current.has(firstBuildProjectKey)),
  )
  const firstBuildHold = Boolean(
    sending && coreLastPromptRef.current?.mode === 'build' && firstBuildProjectKey && !workbenchRestoring
    && !projectHasApp
    && (firstWriteBaseline === undefined || !workflowEvents.slice(firstWriteBaseline).some((event) => event.sourceType === 'preview.ready')),
  )
  // The pane itself stays open (it shows the tips and suggestions while the app is built); only the app inside
  // it is held back until the run is finished, so the merchant never sees a half-written scaffold.
  // The pane stays closed (the chat is the whole screen) until the first runnable version of the app is written:
  // a completed write of a page or the router. Reopening a finished project, or any follow-up edit, opens it as usual.
  const latestAssistantText = latestAssistantContent
  const firstVersionWritten = /<dyad-write\s[^>]*path="src\/(?:pages\/|App\.tsx)[^"]*"[\s\S]*?<\/dyad-write>/.test(latestAssistantText)
  const projectKey = activeStore?.id ?? ''
  if (projectKey && firstVersionWritten && sending && !firstVersionWriteBaselineRef.current.has(projectKey)) firstVersionWriteBaselineRef.current.set(projectKey, workflowEvents.length)
  if (projectKey && !sending) firstVersionWriteBaselineRef.current.delete(projectKey)
  if (projectKey && (firstVersionWritten || buildRunComplete || workbenchRestoring || (activeStore?.dashboardApp?.version ?? 0) > 0)) firstVersionSeenRef.current.add(projectKey)
  // Settled with files actually written: from now on this project has an app, whatever its saved version says.
  // (Questions and restores alone do not count, so a real first build still shows its tips.)
  if (projectKey && !sending && (firstVersionWritten || buildRunComplete || /<dyad-(?:write|search-replace|edit)\s/.test(latestAssistantText))) appBuiltRef.current.add(projectKey)
  // Publish stays off until there is something of the merchant's own to put live.
  const canPublish = hasPublishableVersion({
    version: projectApp?.version,
    publishedUrl: projectApp?.publishedUrl,
    runComplete: buildRunComplete,
    building: sending,
    replies: msgs.filter((message) => message.role === 'assistant').map((message) => message.content),
  })
  const visibleChips = conversationProject ? [] : canPublish ? finishedChips : finishedChips.filter((chip) => chip.kind !== 'publish')
  const publishBlockedTitle = canPublish ? undefined : 'Publish is available once your first version is built'
  const holdForFirstVersion = Boolean(sending && coreLastPromptRef.current?.mode === 'build' && projectKey && !firstVersionSeenRef.current.has(projectKey))
  const previewPaneOpen = previewOpen && !holdForFirstVersion && !conversationProject
  const previewRevealed = corePreviewLoaded && !firstBuildHold
  const livePreviewVisible = Boolean(corePreviewUrl && corePreviewUrl !== 'about:blank#seltra-replay' && activeStore?.id && previewShownFor === activeStore.id && previewRevealed && previewSettled && !previewRecovering)
  const showLastGoodPreview = Boolean(lastGoodPreview && lastGoodPreview.storeId === activeStore?.id && !livePreviewVisible && !firstBuildHold)
  // Reopening an app that already has a saved screenshot (no build running): show it while the live preview starts.
  const previewSnapshotUrl = !sending && !previewSettled && !coreQuestionnaire && !coreBlueprint ? (activeStore?.dashboardApp?.heroSnapshotUrl || activeStore?.heroSnapshotUrl || '') : ''
  if (activeStore?.id && previewPaneOpen && corePreviewLoaded) revealedPreviewProjectsRef.current.add(activeStore.id)
  const latestPreviewEvent = [...workflowEvents].reverse().find((event) => ['preview.restoring', 'preview.failed', 'preview.ready'].includes(event.sourceType ?? ''))
  const previewActivityState = latestPreviewEvent?.sourceType === 'preview.failed' ? 'failed' : latestPreviewEvent?.sourceType === 'preview.restoring' ? 'restoring' : latestPreviewEvent?.sourceType === 'preview.ready' ? 'ready' : structuredWorkflow ? 'building' : undefined
  const previewActivityPayload = latestPreviewEvent?.sourcePayload && typeof latestPreviewEvent.sourcePayload === 'object' ? latestPreviewEvent.sourcePayload as Record<string, unknown> : {}

  return (
    <AccountMenuContext.Provider value={{ credits, isPro: user?.plan === 'premium', onUpgrade: () => setBillingPlansOpen(true) }}>
    <DashboardFrame
      sidebarProps={sidebarProps}
      mobileOpen={mobileSidebar}
      setMobileOpen={setMobileSidebar}
      connection={connection}
      pillDismissed={pillDismissed}
      onDismissConnection={dismissConnection}
      chatSkeleton={!showAgentHome}
      busy={sending}
      streamDown={streamDown}
    >
      <main
        className={cn(
          'dash-canvas relative flex min-h-0 min-w-0 w-full flex-1 flex-col',
          showAgentHome
            ? 'is-wash max-lg:overflow-hidden'
            : 'is-chat h-full min-h-0 overflow-hidden',
        )}
      >
        {showAgentHome ? (
          <EmptyState
            input={input} setInput={setInput} send={sendFromHome} sending={sending || sendPending} name={user?.name ?? ''} email={user?.email ?? ''} userId={user?.id ?? ''}
            onMobileNav={(next) => sidebarProps.setTab(next)}
            merchantProfile={merchantProfile}
            pendingAttachment={pendingAttachment}
            onClearAttachment={clearPendingAttachment}
            coreFiles={coreFiles}
            onRemoveCoreFile={(name) => setCoreFiles((current) => { const index = current.findIndex((file) => file.name === name); return index < 0 ? current : current.filter((_, fileIndex) => fileIndex !== index) })}
            onMoveCoreFile={(index) => setCoreFiles((current) => moveEarlier(current, index))}
            figmaImport={figmaImport}
            onRemoveFigma={() => setFigmaImport(null)}
            stores={storeList}
            storesLoading={storesLoading}
            sidebarOpen={sidebarOpen}
            onToggleSidebar={() => setSidebarOpen((p) => !p)}
            onMenu={() => setMobileSidebar(true)}
            onUpgrade={() => setBillingPlansOpen(true)}
            onOpenBilling={() => setTab('billing')}
            showUpgrade={user?.plan !== 'premium'}
            creditsStrip={<CreditsStrip credits={credits} isPro={user?.plan === 'premium'} onUpgrade={() => setBillingPlansOpen(true)} tx={(text) => translateDashboardText(text, dashboardLanguage)} />}
            onOpenSettings={() => setTab('settings')}
            onOpenHelp={() => setTab('help')}
            onSignOut={signOut}
            activeStore={activeStore}
            onOpenStore={openStoreProject}
            onWarmStore={warmStoreSandbox}
            onSeeAllStores={() => setTab('store')}
            onAttach={handleAgentAttach}
            builderMode={builderMode}
            onBuilderModeChange={setBuilderMode}
            onOpenCoreComposer={(option) => {
              if (option === 'files') {
                const staged = (window as Window & { __seltraBuilderFiles?: File[] }).__seltraBuilderFiles ?? []
                delete (window as Window & { __seltraBuilderFiles?: File[] }).__seltraBuilderFiles
                if (staged.length) setCoreFiles((current) => mergePromptFiles(current, staged))
                return
              }
              if (option === 'figma') { setFigmaUrl(''); setFigmaDialogOpen(true); return }
              void openCoreBuilder({ prompt: input, mode: builderMode, option })
            }}
            announcementVisible={announcementVisible}
            onDismissAnnouncement={dismissAnnouncement}
            runActive={sending}
          />
        ) : (
          <div className="relative flex min-h-0 flex-1 flex-col">
            {workbenchRestoring && <WorkbenchSkeleton showPreview={previewPaneOpen} snapshotUrl={activeStore?.dashboardApp?.heroSnapshotUrl || activeStore?.heroSnapshotUrl || undefined} />}
            <div className={cn('relative z-20 flex h-14 shrink-0 items-center gap-2 px-3 lg:h-12', mobileView === 'store' && 'hidden lg:flex', previewPaneOpen && mobileView === 'chat' && 'lg:w-[clamp(300px,25%,380px)]')}>
              <button type="button" onClick={leaveChat} className="grid h-10 w-10 shrink-0 place-items-center rounded-full border border-white/15 text-white lg:hidden" aria-label="Close chat">
                <X className="h-4 w-4" />
              </button>
              <button type="button" onClick={() => setSidebarOpen((current) => !current)} className="hidden h-8 w-8 shrink-0 place-items-center rounded-lg border border-white/10 text-white lg:grid" aria-label={sidebarOpen ? 'Collapse sidebar' : 'Open sidebar'} title={sidebarOpen ? 'Collapse sidebar' : 'Open sidebar'}>
                <PanelLeft className="h-4 w-4" />
              </button>
              <div className={cn('relative min-w-0 flex-1 max-lg:pointer-events-none max-lg:absolute max-lg:inset-x-0 max-lg:flex max-lg:justify-center', sidebarOpen && 'lg:hidden')}>
                <button type="button" onClick={() => setChatMenuOpen((current) => !current)} className="pointer-events-auto mx-auto flex max-w-[calc(100%-9rem)] items-center justify-center gap-1.5 rounded-xl px-1 py-1 text-[15px] font-medium text-white lg:mx-0 lg:max-w-[240px] lg:justify-start lg:text-[14px]">
                  {workbench.phase === 'submitted' && !workbench.projectName ? <span aria-label="Generating project name" className="h-3 w-36 animate-pulse rounded-full bg-white/10" /> : <span className="truncate">{chatTitle}</span>}
                  <ChevronDown className="h-4 w-4 flex-shrink-0 text-white/50" />
                </button>
                {chatMenuOpen && (
                  <div className="absolute left-1/2 top-full z-30 mt-1 w-64 -translate-x-1/2 overflow-hidden rounded-xl border border-white/10 bg-[#262826] py-1 shadow-2xl lg:left-0 lg:translate-x-0">
                    {conversations.length === 0 ? (
                      <p className="px-3 py-2 text-xs text-white/40">No conversations yet.</p>
                    ) : conversations.slice(0, 8).map((conversation) => (
                      <button
                        key={conversation.id}
                        type="button"
                        onClick={() => { void loadConversationMessages(conversation); setChatMenuOpen(false) }}
                        className="block w-full truncate px-3 py-2 text-left text-[13px] text-white/80 hover:bg-white/5"
                      >
                        {conversation.title || 'Conversation'}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              {!conversationProject && <button type="button" onClick={() => phoneTransition(() => { setPreviewOpen(true); setMobileView('store') }, 'forward')} className="ml-auto h-9 shrink-0 rounded-full border border-white/15 px-4 text-[13px] text-white/85 lg:ml-0 lg:hidden" aria-label="Open preview">
                Preview
              </button>}
              {!previewPaneOpen && !conversationProject && (
                <button type="button" onClick={() => setPreviewOpen(true)} className="hidden h-8 w-8 place-items-center rounded-lg border border-white/10 text-white/80 hover:text-white lg:ml-auto lg:grid" aria-label="Open app preview" title="Open app preview">
                  <Expand className="h-4 w-4" />
                </button>
              )}
            </div>

            <div data-workbench-layout={workbench.layout} className={cn('grid min-h-0 min-w-0 flex-1 grid-cols-1 grid-rows-[minmax(0,1fr)] overflow-x-clip transition-[grid-template-columns,gap] duration-300 ease-in-out motion-reduce:transition-none', previewPaneOpen && mobileView === 'chat' ? 'gap-0 lg:-mt-12 lg:grid-cols-[clamp(300px,25%,380px)_minmax(0,1fr)]' : mobileView === 'store' ? 'gap-0 lg:grid-cols-[minmax(0,1fr)_minmax(0,0fr)] lg:px-3 lg:pb-4' : 'gap-0 px-3 pb-4 sm:px-5 sm:pb-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,0fr)]')}>
              {buildId && (
                <AgentBuildStream
                  headless
                  storeName={storeTitle}
                  buildId={buildId}
                  onPreview={handleBuildPreview}
                  onLaunchStart={handleBuildLaunchStart}
                  onDone={handleBuildDone}
                  onError={handleBuildError}
                  onProgress={setBuildProgress}
                  onConnection={reportConnection}
                />
              )}
              <section className={cn('flex h-full min-h-0 min-w-0 flex-col overflow-x-clip', previewPaneOpen && mobileView === 'chat' && 'lg:pt-12', mobileView === 'store' && 'hidden lg:flex')}>
                <div className="workbench-content relative mx-auto flex min-h-0 w-full min-w-0 flex-1 flex-col">
                {coreGatewayError && <div role="status" className="mx-3 mt-3 flex items-center justify-between gap-3 rounded-xl border border-amber-300/20 bg-amber-300/5 px-3 py-2 text-xs text-amber-100"><span>{coreGatewayError}</span><button type="button" className="shrink-0 rounded-lg bg-amber-200/10 px-2.5 py-1.5 font-medium hover:bg-amber-200/20" onClick={() => void retryCoreConnection()}>Retry connection</button></div>}
                <div ref={scrollRef} onScroll={(event) => { const viewport = event.currentTarget; shouldFollowStreamRef.current = followsStream(shouldFollowStreamRef.current, lastChatTopRef.current, viewport); lastChatTopRef.current = viewport.scrollTop; if (shouldFollowStreamRef.current) setHasNewActivity(false); setScrolledUp(!shouldFollowStreamRef.current) }} className={cn('workbench-scroll flex min-h-0 w-full min-w-0 flex-1 flex-col gap-4 overflow-x-clip overflow-y-auto overscroll-y-contain px-5 pt-3', liveStatus ? 'pb-10' : 'pb-3')}>
                  {msgs.map((message, index) => {
                    if (message.role === 'planner-question' && message.question) {
                      const isLatest = index === msgs.length - 1
                      if (!isLatest) return null
                      return (
                        <PlannerQuestionCard
                          key={message.question.id}
                          question={message.question}
                          index={plannerIndex}
                          total={plannerQueue.length}
                          onSubmit={(value) => void answerPlannerQuestion(value)}
                          onSkip={() => void skipPlannerThread()}
                        />
                      )
                    }
                    if (message.role === 'stopped') {
                      if (message.dismissed) return <p key={`stopped-${index}`} className="text-[15px] text-white/80">Stopped</p>
                      return (
                        <StoppedCard
                          key={`stopped-${index}`}
                          onDismiss={() => setMsgs((prev) => prev.map((item, itemIndex) => itemIndex === index ? { ...item, dismissed: true } : item))}
                          onOpenPreview={() => phoneTransition(() => { setPreviewOpen(true); setMobileView('store') }, 'forward')}
                        />
                      )
                    }
                    if (message.role === 'user') {
                      return (
                        <UserPromptBubble
                          key={`${message.createdAt ?? 'user'}-${index}-user`}
                          content={stripFigmaContext(message.content)}
                          attachments={message.attachments}
                          createdAt={message.createdAt}
                          onEdit={setInput}
                        />
                      )
                    }
                    const isLatestAssistant = index === msgs.map((item) => item.role).lastIndexOf('assistant')
                    // After a reload Core attaches the app later; the store's own record names it already, so the plan's design cards show at once.
                    const planAppId = coreAppRef.current ?? activeStore?.apps?.find((app) => Number.isSafeInteger(app.coreAppId) && app.coreAppId > 0)?.coreAppId
                    const firstAssistantIndex = msgs.findIndex((item) => item.role === 'assistant')
                    const messageKey = `m${index}-${String(message.createdAt ?? '').replace(/[^0-9A-Za-z]/g, '')}`
                    const activeBlueprint = structuredWorkflow ? workflowBlueprint : coreBlueprint
                    return (
                      <div key={`${message.createdAt ?? 'assistant'}-${index}-assistant`} className="w-full min-w-0 max-w-[788px]">
                        <AgentReply
                          fromDesign={isDesignBuildPrompt(msgs.slice(0, index).findLast((item) => item.role === 'user')?.content ?? '')}
                          content={message.content}
                          previewContent={isLatestAssistant && coreStreamingPreview ? coreStreamingPreview : undefined}
                          running={isLatestAssistant && sending}
                          awaiting={isLatestAssistant && Boolean(coreBlueprint || coreQuestionnaire)}
                          appName={streamAppName}
                          firstBuild={index === firstAssistantIndex}
                          isLatest={isLatestAssistant}
                          previewShowing={previewPaneOpen && mobileView !== 'chat'}
                          meta={isLatestAssistant ? streamMeta : undefined}
                          messageKey={messageKey}
                          blueprint={isLatestAssistant && activeBlueprint && activeBlueprint.chatId === coreChatRef.current ? activeBlueprint : undefined}
                          approvalError={isLatestAssistant ? coreBlueprintApprovalError : undefined}
                          onBlueprintApprove={coreBlueprint && (builderMode === 'plan' || Boolean(coreBlueprintApprovalError)) ? approveCoreBlueprint : undefined}
                          onBlueprintNameChange={setCoreBlueprintName}
                          loadAsset={loadCoreGeneratedAsset}
                          blueprintApproved={Boolean(workflowBlueprint && !coreBlueprint)}
                          onOpenPreview={() => phoneTransition(() => { setPreviewOpen(true); setMobileView('store') }, 'forward')}
                          onAddImageToChat={(file) => setCoreFiles((current) => mergePromptFiles(current, [file]))}
                          rating={ratings[messageKey] ?? null}
                          onRate={(value) => rateMessage(messageKey, value)}
                          onUndo={isLatestAssistant && index !== firstAssistantIndex && !sending && activeStore && message.content !== ATTACHMENT_REFUSED_REPLY && replyCanUndo(message.mode, coreLastPromptRef.current?.mode) ? () => { void runCorePrompt('Undo the last change you made and put the store back exactly as it was before it. Then tell me in one sentence what you reverted.', 'build', activeStore, [], false, false) } : undefined}
                          planNote={isLatestAssistant && workflowBlueprint ? [workflowBlueprint.designDirection, workflowBlueprint.primaryColor ? `Brand colour ${workflowBlueprint.primaryColor}` : ''].filter(Boolean).join(' · ') : undefined}
                        />
                        {message.commerceAction && <CommerceActionCard action={message.commerceAction} onConfirm={() => void confirmCommerceAction(index)} onCancel={() => setCommerceActionState(index, { state: 'cancelled' })} />}
                        {isLatestAssistant && coreFrameError && !runMeta.failure && <section className="my-3 rounded-xl border border-red-400/25 bg-red-400/[0.06] px-3.5 py-3" role="alert"><p className="text-sm font-medium text-red-100">That did not finish</p><p className="mt-1 text-[13px] leading-5 text-white/70">{plainFailureMessage({ error: coreFrameError })}</p></section>}
                        {!structuredWorkflow && isLatestAssistant && builderMode === 'plan' && !sending && !coreQuestionnaire && message.content.trim() && activeStore && <button type="button" onClick={() => { setBuilderMode('build'); void runCorePrompt('Build my store from the plan above.', 'build', activeStore) }} className="mt-3 inline-flex items-center gap-2 rounded-xl bg-[#22c55e] px-4 py-2.5 text-sm font-semibold text-[#07210f] shadow-sm hover:bg-[#4ade80]">Continue to build <ArrowRight className="h-4 w-4" /></button>}
                        {!structuredWorkflow && isLatestAssistant && builderMode === 'plan' && !sending && activeStore && typeof planAppId === 'number' && (
                          <DirectionCards
                            key={`directions-${planAppId}`}
                            appId={planAppId}
                            briefCall={planBriefCall}
                            isNewApp={!(activeStore.apps ?? []).some((app) => app.coreAppId === planAppId && (app.version > 0 || Boolean(app.publishedUrl)))}
                            request={directionRequest(msgs.slice(0, index).filter((item) => item.role === 'user').map((item) => stripFigmaContext(item.content)))}
                            content={{ storeName: activeStore.name || 'Your store' }}
                          />
                        )}
                      </div>
                    )
                  })}
                  {corePendingInputs.filter((item) => item.chatId === coreChatRef.current && !item.auto).map((pending) => {
                    const consentRequest = pending.kind === 'agent-consent' || pending.kind === 'mcp-consent'
                    const { title, detail } = consentRequest
                      ? consentCopy(pending.kind, pending.toolName)
                      : { title: 'Seltra needs a quick answer', detail: 'This step can’t be answered here. Send your message again and Seltra will carry on.' }
                    return (
                      <section
                        key={pending.requestId}
                        className="w-full max-w-[680px] rounded-xl border border-white/10 bg-white/[0.04] p-3.5"
                        aria-label={title}
                        role="status"
                      >
                        <p className="text-sm font-medium text-white">{title}</p>
                        <p className="mt-1 text-[13px] leading-5 text-white/65">{detail}</p>
                        {consentRequest && (
                          <div className="mt-3 flex flex-wrap gap-2">
                            <button
                              type="button"
                              disabled={pending.isResponding}
                              onClick={() => void respondToCorePendingInput(pending.requestId, 'accept-once')}
                              className="rounded-lg bg-emerald-400 px-3 py-1.5 text-xs font-semibold text-[#082012] disabled:opacity-50"
                            >
                              Allow
                            </button>
                            <button
                              type="button"
                              disabled={pending.isResponding}
                              onClick={() => void respondToCorePendingInput(pending.requestId, 'decline')}
                              className="rounded-lg border border-white/15 px-3 py-1.5 text-xs font-medium text-white/75 disabled:opacity-50"
                            >
                              Not now
                            </button>
                          </div>
                        )}
                      </section>
                    )
                  })}
                  {coreWatchdog && !structuredWorkflow && (
                    <section
                      className={`w-full max-w-[680px] rounded-xl border px-3.5 py-3 ${coreWatchdog.status === 'failed' ? 'border-red-400/25 bg-red-400/[0.06]' : 'border-amber-300/20 bg-amber-300/[0.05]'}`}
                      role={coreWatchdog.status === 'failed' ? 'alert' : 'status'}
                      aria-live="polite"
                    >
                      <p className="text-sm font-medium text-white">
                        {coreWatchdog.status === 'failed' ? 'That didn’t finish' : 'This is taking longer than usual'}
                      </p>
                      <p className="mt-1 text-[13px] leading-5 text-white/65">
                        {coreWatchdog.status === 'failed' ? 'Your work so far is saved. Send your message again to carry on.' : 'Seltra is still working on it. You can keep this page open.'}
                      </p>
                    </section>
                  )}
                  <RunNotices meta={noticeMeta} active={sending} onRetry={retryCoreTodoRun} onContinue={() => { const last = lastPromptToRetry(); if (last) void runCorePrompt(last.text, last.mode, last.store, [], true, true) }} />
                  {coreQuestionnaire && coreQuestionnaire.questions.length > 0 && <button type="button" onClick={() => document.querySelector("[aria-label='Build questionnaire']")?.scrollIntoView({ block: "nearest", behavior: "smooth" })} className="flex w-fit items-center gap-1 rounded-md px-1 py-0.5 text-[13px] text-white/55 hover:text-white/85" aria-label="Waiting for answers">Waiting for answers<ChevronRight className="h-3.5 w-3.5" /></button>}
                  
        {workbench.phase === 'error' && !runMeta.failure && !appDrawsFine && !attachmentRefusalText(workbench.error) && <section className="w-full max-w-[680px] rounded-xl border border-rose-300/15 bg-[#171b19] p-3" role="alert"><p className="text-sm text-white/75">{workbench.error ? plainFailureMessage({ error: workbench.error }) : 'Seltra couldn’t finish this request. Retry to continue.'}</p><button type="button" className="mt-2 rounded-lg bg-emerald-400 px-3 py-1.5 text-sm font-semibold text-[#082012]" onClick={() => { const last = coreLastPromptRef.current; if (last?.store) { dispatchWorkbench({ type: 'send', keepSplit: Boolean(corePreviewUrl) }); void runCorePrompt(last.text, last.mode, last.store, [], false, true) } }}>Retry</button></section>}
                  {!structuredWorkflow && workbench.phase === 'planReady' && !coreBlueprint && <section className="w-full max-w-[680px] rounded-2xl border border-emerald-400/20 bg-[#171b19] p-4" aria-label="App plan"><p className="font-semibold text-white">Your app plan is ready</p><p className="mt-1 text-sm text-white/55">A focused services catalog with clear tiers and contact details.</p><button type="button" onClick={() => { setAgentStreamPhase('building'); setPreviewOpen(true); setSidebarOpen(false); replayApprovalResolveRef.current?.(); replayApprovalResolveRef.current = null }} className="mt-3 rounded-xl bg-emerald-400 px-4 py-2.5 text-sm font-semibold text-[#082012]">Approve and build</button></section>}
                  {!structuredWorkflow && (buildProgress && (buildId || buildProgress.phase === 'ready' || buildProgress.phase === 'error')) && (
                    <BuildFlow
                      key={buildProgress.phase === 'error' ? 'failed' : (buildId ?? 'done')}
                      progress={buildProgress}
                      onOpenPreview={() => phoneTransition(() => { setPreviewOpen(true); setMobileView('store') }, 'forward')}
                      onRetry={retryBuild}
                    />
                  )}
                </div>
                {liveStatus ? <LiveStatusLine text={liveStatus} onClick={() => { const viewport = scrollRef.current; if (viewport) viewport.scrollTo({ top: viewport.scrollHeight, behavior: 'smooth' }) }} /> : null}
                {scrolledUp && <button type="button" aria-label="Scroll to the latest message" onClick={() => { const viewport = scrollRef.current; if (viewport) viewport.scrollTo({ top: viewport.scrollHeight, behavior: 'smooth' }); shouldFollowStreamRef.current = true; setScrolledUp(false); setHasNewActivity(false) }} className={cn('absolute left-1/2 z-20 grid h-9 w-9 -translate-x-1/2 place-items-center rounded-full border border-white/15 bg-[#252925] text-white shadow-lg hover:bg-[#303530]', liveStatus ? 'bottom-10' : 'bottom-3')}><ChevronDown className="h-4 w-4" /></button>}
                </div>
                <div className="workbench-composer mx-auto w-full min-w-0 shrink-0 px-2 pb-2 pt-1">
                  <ModelQueueNotice active={sending && Boolean(activeStore)} check={checkModelQueue} />
                  {coreQuestionnaire && <div className="mb-3" aria-label="Questionnaire"><CoreQuestionnaireCard questionnaire={coreQuestionnaire} onSubmit={respondToCoreQuestionnaire} onRetry={() => {
                    const last = lastPromptToRetry()
                    if (last) {
                      setCoreQuestionnaire(null)
                      void runCorePrompt(last.text, last.mode, last.store, [], false, true)
                    }
                  }} /></div>}
                  {visibleChips.length > 0 && <div className="mb-2 flex gap-2 overflow-x-auto px-1 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" aria-label="Suggestions" data-testid="suggestion-chips">
                    {visibleChips.map((chip, chipIndex) => <button key={chip.label} type="button" onClick={() => { if (chip.kind === 'publish') { setPublishPanelOpen(true); return } const last = coreLastPromptRef.current; const store = last?.store ?? activeStore; if (store && chip.prompt) void runCorePrompt(chip.prompt, 'build', store, [], false, false) }} className={cn('shrink-0 whitespace-nowrap rounded-full px-3 py-1.5 text-[13px] font-medium', chipIndex === 0 ? 'bg-[#16a34a] text-white hover:bg-[#15803d]' : 'border border-white/[0.14] text-white/80 hover:bg-white/[0.06]')}>{chip.label}</button>)}
                  </div>}
                  <CreditsStrip credits={credits} isPro={user?.plan === 'premium'} onUpgrade={() => setBillingPlansOpen(true)} tx={(text) => translateDashboardText(text, dashboardLanguage)} className="lg:hidden" />
                  <ChatInput
                    input={input}
                    setInput={setInput}
                    send={send}
                    sending={sending || Boolean(buildId)}
                    busy={sending || Boolean(buildId)}
                    onStop={stopGeneration}
                    variant="chat"
                    selectionChips={coreSelectedComponents.map((component) => ({ key: component.id, label: component.tag ?? component.name }))}
                    onClearSelection={() => { coreSelectedRef.current = []; setCoreSelectedComponents([]) }}
                    placeholder={coreSelectedComponents.length > 0 ? 'Ask Seltra to modify the selected element…' : sending || buildId ? (latestAssistantContent.trim() ? 'Send follow-up…' : 'Tell Seltra what to do instead…') : 'Ask Seltra…'}
                    onAttach={handleAgentAttach}
                    pendingAttachment={pendingAttachment}
                    coreFiles={coreFiles}
                    onRemoveCoreFile={(name) => setCoreFiles((current) => { const index = current.findIndex((file) => file.name === name); return index < 0 ? current : current.filter((_, fileIndex) => fileIndex !== index) })}
                    onMoveCoreFile={(index) => setCoreFiles((current) => moveEarlier(current, index))}
                    figmaImport={figmaImport}
                    onRemoveFigma={() => setFigmaImport(null)}
                    onClearAttachment={clearPendingAttachment}
                    builderMode={builderMode}
                    onBuilderModeChange={setBuilderMode}
                    onOpenCoreComposer={(option) => {
                      if (option === 'files') {
                        const staged = (window as Window & { __seltraBuilderFiles?: File[] }).__seltraBuilderFiles ?? []
                        delete (window as Window & { __seltraBuilderFiles?: File[] }).__seltraBuilderFiles
                        if (staged.length) setCoreFiles((current) => mergePromptFiles(current, staged))
                        return
                      }
                      if (option === 'figma') { setFigmaUrl(''); setFigmaDialogOpen(true); return }
                      void openCoreBuilder({ prompt: input, mode: builderMode, option })
                    }}
                  />
                </div>
              </section>

              {(
                <WorkbenchPreviewDock open={previewPaneOpen} className={cn('h-full min-h-0 min-w-0 w-full flex-col overflow-hidden transition-opacity duration-300 lg:flex lg:w-auto', !previewPaneOpen && 'pointer-events-none opacity-0', mobileView === 'chat' ? 'hidden lg:flex' : 'flex')}>
                  <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[oklch(0.2474_0.002_107)]">
                    <div className="relative flex h-14 shrink-0 items-center justify-between px-3 lg:hidden">
                      <button type="button" onClick={() => { setRouteMenuOpen(false); phoneTransition(() => setMobileView('chat'), 'back') }} className="grid h-10 w-10 place-items-center rounded-full border border-white/15 text-white" aria-label="Back to chat">
                        <ChevronLeft className="h-5 w-5" />
                      </button>
                      <div className="flex items-center gap-2">
                        <button type="button" onClick={() => setRouteMenuOpen((open) => !open)} className="grid h-10 w-10 place-items-center rounded-full border border-white/15 text-white/80" aria-label="Preview actions" aria-expanded={routeMenuOpen}>
                          <MoreHorizontal className="h-4 w-4" />
                        </button>
                        <button type="button" disabled={!canPublish} title={publishBlockedTitle} onClick={() => setPublishPanelOpen((open) => !open)} className="inline-flex h-9 items-center rounded-full bg-[#1f9d55] px-4 text-[14px] font-medium text-white disabled:cursor-not-allowed disabled:opacity-40" aria-label="Publish project">
                          Publish
                        </button>
                      </div>
                      {routeMenuOpen && (
                        <div className="absolute right-3 top-12 z-40 w-52 overflow-hidden rounded-xl border border-white/10 bg-[#262826] py-1 shadow-2xl">
                          <button type="button" className="block w-full px-3 py-2.5 text-left text-[13px] text-white/80 hover:bg-white/5" onClick={() => { setRouteMenuOpen(false); if (corePreviewUrl) void recoverCorePreview(); else setPreviewReloadKey((key) => key + 1) }}>Reload preview</button>
                          {corePreviewUrl && <a href={corePreviewDisplayUrl} target="_blank" rel="noreferrer" className="block px-3 py-2.5 text-[13px] text-white/80 hover:bg-white/5" onClick={() => setRouteMenuOpen(false)}>Open in a new tab</a>}
                        </div>
                      )}
                    </div>
                    <div className="hidden h-12 shrink-0 items-center justify-between gap-2 px-3 lg:flex">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <button type="button" disabled={!corePreviewUrl} onClick={() => setPreviewDevice((device) => device === 'desktop' ? 'tablet' : device === 'tablet' ? 'mobile' : 'desktop')} className="grid h-8 w-8 place-items-center rounded-lg text-white/65 hover:bg-white/10 hover:text-white disabled:opacity-30" aria-label={`Preview size: ${previewDevice}. Click to change`} title={`Preview size: ${previewDevice}`}>
                          {previewDevice === 'mobile' ? <Smartphone className="h-4 w-4" /> : previewDevice === 'tablet' ? <Tablet className="h-4 w-4" /> : <Monitor className="h-4 w-4" />}
                        </button>
                        <div className="relative min-w-0">
                          <div className="flex h-8 min-w-0 items-center rounded-full bg-white/[0.06] text-[14px] text-white/80">
                            <button type="button" className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-white/60 hover:text-white disabled:opacity-30" aria-label="Reload preview" title="Reload preview" onClick={() => corePreviewUrl ? void recoverCorePreview() : setPreviewReloadKey((key) => key + 1)} disabled={!corePreviewUrl || previewRecovering}>
                              <RefreshCw className={cn('h-3.5 w-3.5', previewRecovering && 'animate-spin')} />
                            </button>
                            <button type="button" disabled={!corePreviewUrl} onClick={() => setRouteMenuOpen((open) => !open)} aria-haspopup="listbox" aria-expanded={routeMenuOpen} className="flex h-8 min-w-[140px] max-w-[220px] flex-1 items-center justify-between gap-2 rounded-full pl-2 pr-3 text-left disabled:opacity-40">
                              <span className="min-w-0 flex-1 truncate text-center">{routeLabel(previewRoute)}</span>
                              <ChevronDown className="h-4 w-4 shrink-0 text-white/55" />
                            </button>
                          </div>
                          {routeMenuOpen && <ul role="listbox" aria-label="Pages" className="absolute left-0 top-full z-40 mt-1 max-h-72 w-full min-w-[200px] overflow-y-auto rounded-xl border border-white/10 bg-[oklch(0.272_0.002_107)] p-1 text-[14px] shadow-2xl">
                            {previewRoutes.map((path) => <li key={path} role="option" aria-selected={path === previewRoute}><button type="button" onClick={() => navigatePreviewRoute(path)} className={cn('flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-white/80 hover:bg-white/[0.07]', path === previewRoute && 'bg-white/[0.07] text-white')}><span className="truncate">{routeLabel(path)}</span><span className="shrink-0 text-xs text-white/35">{path}</span></button></li>)}
                          </ul>}
                        </div>
                        {corePreviewUrl ? (
                          <button type="button" onClick={() => void openPreviewInNewTab()} className="grid h-8 w-8 place-items-center rounded-lg text-white/65 hover:bg-white/10 hover:text-white" aria-label="Open preview in a new tab" title="Open preview in a new tab"><ExternalLink className="h-4 w-4" /></button>
                        ) : (
                          <span className="grid h-8 w-8 place-items-center rounded-lg text-white/25" aria-disabled="true"><ExternalLink className="h-4 w-4" /></span>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <button type="button" disabled={!canPublish} title={publishBlockedTitle ?? 'Publish project'} onClick={() => setPublishPanelOpen((open) => !open)} className={cn('globe-host disabled:cursor-not-allowed disabled:opacity-40 inline-flex h-8 items-center gap-1.5 rounded-full bg-[#1f9d55] pl-3 pr-3.5 text-[14px] font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.32),inset_0_0_0_1px_rgba(255,255,255,0.14)] transition-colors hover:bg-[#23ad5e]', publishPanelOpen && 'bg-[#23ad5e]')} aria-label="Publish project" aria-expanded={publishPanelOpen}>
                          <LottieIcon name="globe" fallback={AnimatedGlobe} className="h-4 w-4" />
                          Publish
                        </button>
                        <button type="button" onClick={() => setPreviewOpen(false)} className="grid h-8 w-8 place-items-center rounded-lg text-white/50 hover:bg-white/5 hover:text-white" aria-label="Close preview" title="Close preview">
                          <X className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                    <div className="relative min-h-0 flex-1 overflow-hidden bg-[oklch(0.2474_0.002_107)] lg:mb-2 lg:mr-2 lg:rounded-2xl">
                      {corePreviewUrl && previewRevealed && corePreviewUrl !== 'about:blank#seltra-replay' && <PreviewDock mode={coreElementPickerActive ? 'select' : previewTool ?? 'idle'} selectionCount={coreSelectedComponents.length} textChanges={textChanges.length} onSendText={sendTextChanges} onClearText={clearTextChanges} commentsCount={previewComments.length} clickToAdd={commentClickToAdd} annotation={{ canUndo: annotStrokes.length > 0, canRedo: annotRedo.length > 0, hasStrokes: annotStrokes.length > 0 }} busy={Boolean(annotateCaptureRef.current)} onTool={selectPreviewTool} onClearSelection={() => { coreSelectedRef.current = []; setCoreSelectedComponents([]) }} onUndo={undoAnnotation} onRedo={redoAnnotation} onClearAnnotation={() => { setAnnotStrokes([]); setAnnotRedo([]) }} onDoneAnnotation={finishAnnotation} onToggleClickToAdd={() => setCommentClickToAdd((value) => !value)} />}
                      {corePreviewUrl && corePreviewUrl !== 'about:blank#seltra-replay' ? (
                        <div className="relative h-full min-w-0 overflow-hidden">
                          <div className="absolute inset-y-0 left-1/2 -translate-x-1/2 overflow-hidden rounded-2xl shadow-[0_0_0_1px_rgba(119,119,113,0.32)] transition-[width] duration-150 ease-out motion-reduce:transition-none bg-[oklch(0.2474_0.002_107)]" style={{ width: previewDevice === 'mobile' ? 'min(393px, 100%)' : previewDevice === 'tablet' ? 'min(834px, 100%)' : '100%' }}>
                          {/* Behind the frame: shown only where the app is blank (rebuilding, or a render that just crashed), never white. */}
                          <PreviewBlurLoader snapshotUrl={activeStore?.dashboardApp?.heroSnapshotUrl || activeStore?.heroSnapshotUrl || undefined} accent={(workflowBlueprint ?? coreBlueprint)?.primaryColor} />

                          <iframe ref={corePreviewFrameRef} key={previewReloadKey} title="Seltra app preview" src={corePreviewDisplayUrl} onLoad={() => { setCorePreviewLoaded(true); setPreviewShownFor(activeStore?.id ?? ''); setCorePreviewError(''); setCoreConnectionError('') }} sandbox="allow-same-origin allow-scripts allow-forms allow-popups allow-modals allow-orientation-lock allow-pointer-lock allow-presentation allow-downloads" className="relative h-full w-full border-0 bg-transparent" style={{ colorScheme: 'normal' }} allow="clipboard-read; clipboard-write; fullscreen; microphone; camera; display-capture; geolocation; autoplay; picture-in-picture" />
                          {previewTool === 'annotate' && <AnnotationLayer strokes={annotStrokes} onCommit={commitAnnotation} />}
                          {(previewTool === 'comment' || previewComments.length > 0) && <div className={cn('absolute inset-0 z-10', previewTool === 'comment' ? 'cursor-crosshair' : 'pointer-events-none')} onClick={previewTool === 'comment' && commentClickToAdd && !commentDraft ? (event) => { void placeComment(event) } : undefined}>
                            {previewComments.map((comment, index) => <span key={comment.id} title={comment.text} className="pointer-events-auto absolute grid h-6 w-6 -translate-x-1/2 -translate-y-full place-items-center rounded-full rounded-bl-none bg-[#16a34a] text-[11px] font-semibold text-white shadow-lg ring-2 ring-white/70" style={{ left: `${comment.px * 100}%`, top: `${comment.py * 100}%` }}>{index + 1}</span>)}
                            {commentDraft && <div className="absolute z-20 w-[260px] rounded-2xl border border-white/20 bg-[#1b1c1b]/90 p-2.5 shadow-2xl backdrop-blur-xl" style={{ left: `clamp(8px, calc(${commentDraft.px * 100}% - 20px), calc(100% - 268px))`, top: `clamp(8px, calc(${commentDraft.py * 100}% + 12px), calc(100% - 150px))` }} onClick={(event) => event.stopPropagation()}>
                              <p className="mb-1.5 truncate text-[11px] text-white/55">{commentDraft.name ? `On ${commentDraft.tag ?? 'element'} · ${commentDraft.text ? commentDraft.text.slice(0, 40) : commentDraft.name}` : 'On the page'}</p>
                              <textarea autoFocus value={commentDraft.note} onChange={(event) => setCommentDraft((draft) => draft ? { ...draft, note: event.target.value } : draft)} onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); sendComment() } if (event.key === 'Escape') setCommentDraft(null) }} rows={3} placeholder="What should change here?" className="w-full resize-none rounded-lg border border-white/10 bg-black/30 px-2.5 py-2 text-[13px] text-white outline-none placeholder:text-white/35 focus:border-[#22c55e]/60" />
                              <label className="mt-2 flex cursor-pointer items-center gap-2 text-[12px] text-white/75"><input type="checkbox" checked={commentDraft.send} onChange={(event) => setCommentDraft((draft) => draft ? { ...draft, send: event.target.checked } : draft)} className="h-3.5 w-3.5 accent-[#16a34a]" />Send to Seltra to make this change</label>
                              <div className="mt-2 flex justify-end gap-1.5"><button type="button" onClick={() => setCommentDraft(null)} className="h-7 rounded-md px-2.5 text-xs text-white/65 hover:bg-white/10">Cancel</button><button type="button" onClick={sendComment} disabled={!commentDraft.note.trim()} className="h-7 rounded-md bg-[#16a34a] px-3 text-xs font-medium text-white hover:bg-[#15803d] disabled:opacity-40">{commentDraft.send ? 'Send' : 'Save'}</button></div>
                            </div>}
                          </div>}
                          </div>
                          {(firstBuildHold || ((!previewRevealed || !previewSettled) && !(activeStore?.id && previewShownFor === activeStore.id)) || previewActivityState === 'failed') &&<div className="absolute inset-0 z-10"><WorkbenchPreviewSurface snapshotUrl={previewSnapshotUrl} questionnaire={Boolean(coreQuestionnaire)} planReady={Boolean(coreBlueprint)} replay={(sending || Boolean(workflowRunId)) && !coreQuestionnaire && !coreBlueprint} tip={previewTipIndex} paused={previewTipPaused} dismissed={previewTipsDismissed} onPause={() => setPreviewTipPaused((value) => !value)} onDismiss={() => setPreviewTipsDismissed(true)} onTip={setPreviewTipIndex} previewState={previewActivityState} previewMessage={typeof previewActivityPayload.error === 'string' ? previewActivityPayload.error : undefined} previewAttempt={typeof previewActivityPayload.attempt === 'number' ? previewActivityPayload.attempt : typeof previewActivityPayload.attempts === 'number' ? previewActivityPayload.attempts : undefined} onRetryPreview={() => setPreviewReloadKey((key) => key + 1)} /></div>}
                          {previewRecovering && <div className="absolute inset-0 z-20"><PreviewBlurLoader snapshotUrl={activeStore?.dashboardApp?.heroSnapshotUrl || activeStore?.heroSnapshotUrl || undefined} accent={(workflowBlueprint ?? coreBlueprint)?.primaryColor} label="Restoring your preview…" /></div>}
                          {!previewRecovering && previewRecoveryError && <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 bg-[#141615]/95 px-6 text-center text-white backdrop-blur-sm" role={previewRecoveryError && !previewRecovering ? 'alert' : 'status'}>
                            <div className="grid h-12 w-12 place-items-center rounded-2xl bg-emerald-400/10 text-emerald-300">{previewRecovering ? <Loader2 className="h-5 w-5 animate-spin" /> : <RefreshCw className="h-5 w-5" />}</div>
                            <p className="text-sm font-medium">{previewRecovering ? 'Restoring preview' : 'Preview needs to reconnect'}</p>
                            <p className="max-w-sm text-xs leading-5 text-white/55">{previewRecovering ? 'Checking the connection to your running app.' : 'We couldn’t reconnect to the running app. Try again in a moment.'}</p>
                            {!previewRecovering && previewRecoveryError && <details className="max-w-full text-left text-xs text-white/45"><summary className="cursor-pointer hover:text-white/70">Show details</summary><pre className="mt-2 max-h-32 max-w-full overflow-y-auto overflow-x-hidden whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{previewRecoveryError}</pre></details>}
                            {!previewRecovering && <button type="button" onClick={() => void recoverCorePreview()} className="mt-1 rounded-xl bg-emerald-400 px-4 py-2 text-sm font-semibold text-[#082012] hover:bg-emerald-300">Try again</button>}
                          </div>}
                          {(corePreviewError || coreConnectionError) && <div role="alert" className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 bg-[#141615]/95 px-6 text-center"><img src="/assets/brand/mark.png" alt="" className="h-12 w-12 object-contain"/><p className="max-w-sm text-sm text-white/80">Seltra couldn’t start the app preview.</p><button type="button" className="rounded-xl bg-emerald-400 px-4 py-2 text-sm font-semibold text-[#082012] hover:bg-emerald-300" onClick={() => { setCorePreviewError(''); setCoreConnectionError(''); setCorePreviewLoaded(false); if (corePreviewUrl) { setPreviewReloadKey((key) => key + 1); void recoverCorePreview() } else void retryCoreConnection() }}>Retry preview</button></div>}
                          {corePreviewConsoleOpen && <section aria-label="Core preview console" className="absolute inset-x-0 bottom-0 z-10 flex h-[38%] min-h-28 flex-col border-t border-white/15 bg-[#111312]/95 text-[11px] text-white backdrop-blur"><div className="flex items-center justify-between border-b border-white/10 px-3 py-2"><span>Core preview console</span><button type="button" onClick={() => setCorePreviewConsole([])} className="text-white/55 hover:text-white">Clear</button></div><div className="min-h-0 flex-1 overflow-y-auto p-2 font-mono">{corePreviewConsole.length ? corePreviewConsole.map((entry, index) => <p key={`${entry.timestamp}-${index}`} className={cn('whitespace-pre-wrap break-words py-0.5', entry.level === 'error' ? 'text-red-300' : entry.level === 'warn' ? 'text-amber-200' : 'text-white/70')}><span className="mr-2 text-white/35">{new Date(entry.timestamp).toLocaleTimeString()}</span>{entry.message || `[${entry.level}]`}</p>) : <p className="p-2 text-white/40">No console messages yet.</p>}</div></section>}
                          
                        </div>
                      ) : (
                        corePreviewUrl === 'about:blank#seltra-replay' ? <ReplayPreviewMock /> : <WorkbenchPreviewSurface snapshotUrl={previewSnapshotUrl} questionnaire={Boolean(coreQuestionnaire)} planReady={Boolean(coreBlueprint)} replay={(sending || Boolean(workflowRunId)) && !coreQuestionnaire && !coreBlueprint} tip={previewTipIndex} paused={previewTipPaused} dismissed={previewTipsDismissed} onPause={() => setPreviewTipPaused((value) => !value)} onDismiss={() => setPreviewTipsDismissed(true)} onTip={setPreviewTipIndex} previewState={previewActivityState} previewMessage={typeof previewActivityPayload.error === 'string' ? previewActivityPayload.error : undefined} previewAttempt={typeof previewActivityPayload.attempt === 'number' ? previewActivityPayload.attempt : typeof previewActivityPayload.attempts === 'number' ? previewActivityPayload.attempts : undefined} onRetryPreview={() => setPreviewReloadKey((key) => key + 1)} />
                      )}
                          {showLastGoodPreview && lastGoodPreview && <div className="absolute inset-0 z-[15] bg-[oklch(0.2474_0.002_107)]" data-testid="last-good-preview">
                            <iframe title="Your last saved version" src={lastGoodPreview.url} sandbox="allow-same-origin allow-scripts allow-forms allow-popups" className="h-full w-full border-0 bg-white" />
                            <div className="pointer-events-none absolute left-1/2 top-3 -translate-x-1/2 rounded-full border border-white/15 bg-[#141615]/85 px-3 py-1.5 text-[12px] text-white/80 shadow-lg backdrop-blur" role="status">
                              <span className="inline-flex items-center gap-2"><Loader2 className="h-3.5 w-3.5 animate-spin" />Your last saved version · the live preview is starting</span>
                            </div>
                          </div>}
                          {/* Publish panel: available while the preview is still loading too. */}
                          {publishPanelOpen && FF_PUBLISH && activeStore && <div className="absolute inset-0 z-30 flex items-start justify-end p-3 sm:p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) setPublishPanelOpen(false) }}>
                            <PublishPanel open store={activeStore} builderCoreAppId={coreAppRef.current} isAgentBusy={sending} onUpgrade={user?.plan === 'premium' ? undefined : () => setBillingPlansOpen(true)} getCoreSession={getPublishCoreSession} beforePublish={async () => { await coreRunEventQueueRef.current.catch(() => undefined); await coreRunFinalizationRef.current?.promise.catch(() => undefined) }} onClose={() => setPublishPanelOpen(false)} onRenameSubdomain={renameStoreSubdomain} onSlugChanged={applyRenamedSubdomain} getVisits={getSiteVisits} onOpenAnalytics={() => { setPublishPanelOpen(false); setTab('site-analytics') }} onAskSeltra={(prompt) => { void runCorePrompt(prompt, 'build', activeStore) }} onFixWithSeltra={(logTail) => {
                              void runCorePrompt(`Fix the failed production deployment. Build log tail:\n${logTail}`, 'build', activeStore)
                              setPublishPanelOpen(false)
                            }} />
                          </div>}
                          {publishPanelOpen && !FF_PUBLISH && <div className="absolute inset-0 z-30 flex items-start justify-end bg-slate-950/10 p-3 backdrop-blur-[1px] sm:p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) setPublishPanelOpen(false) }}>
                            <section role="dialog" aria-modal="true" aria-label="Publish app" className="publish-panel-motion w-full max-w-[390px] origin-top-right rounded-[26px] border border-slate-200 bg-[#fbfcfb] p-5 text-slate-900 shadow-[0_24px_70px_rgba(16,24,20,.22)] sm:p-6">
                              <div className="flex items-start justify-between gap-4">
                                <div><div className="flex items-center gap-2"><span className={cn('h-2.5 w-2.5 rounded-full', projectIsPublished ? 'bg-emerald-500' : 'bg-slate-300')} /><p className="text-sm font-semibold">{projectIsPublished ? 'Published' : 'Ready when you are'}</p></div><p className="mt-1 text-sm text-slate-500">{projectIsPublished ? 'Your website is up to date.' : 'Your app is still in preview.'}</p></div>
                                <button type="button" onClick={() => setPublishPanelOpen(false)} className="-mr-2 -mt-2 grid h-9 w-9 place-items-center rounded-full text-slate-500 transition hover:bg-slate-100 hover:text-slate-900" aria-label="Close publish panel"><X className="h-4 w-4" /></button>
                              </div>
                              <div className="mt-5 rounded-2xl border border-slate-200 bg-white px-4 py-3.5"><p className="text-[11px] font-medium uppercase tracking-[0.12em] text-slate-500">Website address</p><p className="mt-1.5 truncate text-sm font-medium text-slate-800">{publishedProjectUrl || 'A public URL will appear here'}</p></div>
                              <div className="mt-4 rounded-2xl border border-slate-200 bg-white p-4">
                                <div className="flex items-center justify-between gap-3"><div><p className="text-sm font-medium">Deployment</p><p className="mt-1 text-xs text-slate-500">One-click publishing is being switched on for your account.</p></div><span className="shrink-0 rounded-full bg-emerald-50 px-2.5 py-1 text-[10px] font-medium text-emerald-700">Coming soon</span></div>
                              </div>
                              <p className="mt-4 text-xs leading-5 text-slate-500">Publishing will be available here once deployment connections are ready. Your preview and project files remain available.</p>
                            </section>
                          </div>}
                    </div>
                  </div>
                </WorkbenchPreviewDock>
              )}
            </div>
          </div>
        )}
      </main>
      <FigmaImportDialog open={figmaDialogOpen} value={figmaUrl} onChange={setFigmaUrl} busy={figmaImporting} needsConnect={figmaConnected === false} waiting={figmaWaiting} onCancelWait={() => figmaWaitRef.current?.abort()} onClose={() => setFigmaDialogOpen(false)} onSubmit={submitFigmaImport} />
      <LogoutConfirm open={logoutOpen} onCancel={() => setLogoutOpen(false)} onConfirm={performSignOut} warning={sending ? 'A build is running and will stop updating here.' : undefined} />
      <AnimatePresence>{projectLimitOpen && <ProjectLimitDialog open info={projectLimitInfo} onClose={() => setProjectLimitOpen(false)} onUpgrade={() => { setProjectLimitOpen(false); setTab('billing') }} />}</AnimatePresence>
      <AnimatePresence>{billingPlansOpen && <BillingPlansModal plan={user?.plan ?? 'free'} credits={credits} onClose={() => setBillingPlansOpen(false)} />}</AnimatePresence>
    </DashboardFrame>
    </AccountMenuContext.Provider>
  )
}

function BillingPlansModal({ plan, credits, onClose }: {
  plan: 'free' | 'premium'
  credits: { used: number; limit: number; balance?: number; held?: number; resetsAt: string; period?: 'day' | 'month'; monthlyCap?: number; monthlyRemaining?: number } | null
  onClose: () => void
}) {
  const [period, setPeriod] = useState<'monthly' | 'yearly'>('monthly')
  const [review, setReview] = useState<'monthly' | 'yearly' | null>(null)
  const freeFeatures = ['1 store or project', '5 AI credits daily, resetting at 12am UTC', 'Conversation agent with commerce tools', 'Edit your store through chat', 'Seltra subdomain (shop.seltra.co)', '“Powered by Seltra” badge', 'Customer and store data opted in to internal model training', '2% per transaction']
  const proFeatures = ['3 stores or projects', 'Capped shared AI credits sized for all your projects', 'Pro Design Intelligence: chat, component edits, and annotator', 'Custom domain search with managed purchase and store setup', 'Conversation agents with commerce tools', 'Advanced SEO, GEO and AEO for search and AI recommendations', 'Tier 2 support with priority', 'Remove the Seltra badge', 'Opt out of internal model training at any time']
  const creditUsage = credits ? Math.min(100, Math.round((creditsUsed(credits) / Math.max(credits.limit, 1)) * 100)) : 0

  // Same approved Pro benefits as desktop; no rollover, top-up or other unapproved promises.
  const mobileUnlocks = proFeatures
  return (
    <>
    {review && <ProCheckoutReview api={apiFetch} period={review} onBack={() => setReview(null)} />}
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }} className="fixed inset-0 z-[100] grid place-items-center bg-black/60 p-4 lg:hidden" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <motion.section initial={{ opacity: 0, y: 28, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 18, scale: 0.97, transition: { duration: 0.18 } }} transition={{ type: 'spring', stiffness: 360, damping: 30 }} role="dialog" aria-modal="true" aria-labelledby="pro-unlocks-title" className="relative w-full max-w-[420px] overflow-hidden rounded-[28px] bg-[#1a1c1b] px-5 pb-5 pt-5 text-white shadow-2xl">
        <button type="button" onClick={onClose} aria-label="Close upgrade" className="absolute right-4 top-4 grid h-9 w-9 place-items-center rounded-full text-white/70 hover:bg-white/10"><X className="h-4 w-4" /></button>
        <h2 id="pro-unlocks-title" className="pr-10 text-[22px] font-semibold tracking-[-0.03em] text-[#3ddc84]">Pro plan unlocks</h2>
        <ul className="relative z-10 mt-4 max-w-[230px] space-y-2.5 text-[14px] text-white/90">
          {mobileUnlocks.map((item) => <li key={item} className="flex items-start gap-2"><Check className="mt-0.5 h-4 w-4 shrink-0 text-[#3ddc84]" />{item}</li>)}
        </ul>
        {/* The mark sits beside the list, clear of the green button. */}
        <img src="/assets/brand/mark.png" alt="" className="pointer-events-none absolute -right-6 top-[34%] h-36 w-36 object-contain opacity-80" />
        <button type="button" onClick={() => setReview(period)} disabled={plan === 'premium'} className="relative z-10 mt-6 h-12 w-full rounded-xl bg-[#1f8f4a] text-[15px] font-medium text-white hover:bg-[#187a3e] disabled:opacity-60">{plan === 'premium' ? 'You’re on Pro' : 'Upgrade to Pro'}</button>
      </motion.section>
    </motion.div>
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }} className="fixed inset-0 z-[100] hidden items-end justify-center bg-slate-950/35 p-0 backdrop-blur-[3px] sm:items-center sm:p-5 lg:flex" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <motion.section initial={{ opacity: 0, y: 26, scale: 0.985 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 16, scale: 0.99 }} transition={{ type: 'spring', stiffness: 300, damping: 28 }} role="dialog" aria-modal="true" aria-labelledby="billing-plans-title" className="relative flex max-h-[94dvh] w-full max-w-[1180px] flex-col overflow-hidden rounded-t-[28px] border border-slate-200 bg-[#fbfcfb] text-slate-950 shadow-[0_32px_100px_rgba(0,0,0,.24)] sm:rounded-[28px]">
        <header className="shrink-0 border-b border-slate-200/80 px-5 pb-4 pt-3 sm:px-8 sm:pb-5 sm:pt-4">
          <div className="mx-auto mb-4 h-1.5 w-16 rounded-full bg-slate-300 sm:hidden" />
          <div className="flex items-start justify-between gap-4"><div><div className="flex items-center gap-2"><img src="/assets/brand/mark.png" alt="" className="h-6 w-6 object-contain"/><span className="text-[11px] font-semibold tracking-[0.16em] text-emerald-800">SELTRA / PLANS</span></div><h2 id="billing-plans-title" className="mt-2 text-[22px] font-semibold tracking-[-0.03em] sm:text-[26px]">Plan &amp; usage</h2><p className="mt-1 text-sm text-slate-500">Manage your subscription and choose what works for your business.</p></div><button type="button" onClick={onClose} aria-label="Close plan and usage" className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-slate-500 transition hover:bg-slate-100 hover:text-slate-900"><X className="h-4 w-4" /></button></div>
          <div className="mt-4 flex justify-center"><div className="inline-flex items-center rounded-full border border-slate-200 bg-white p-1 shadow-sm" aria-label="Billing period"><button type="button" onClick={() => setPeriod('monthly')} aria-pressed={period === 'monthly'} className={cn('rounded-full px-4 py-2 text-sm font-medium transition', period === 'monthly' ? 'bg-slate-100 text-slate-950 shadow-sm' : 'text-slate-500 hover:text-slate-800')}>Monthly</button><button type="button" onClick={() => setPeriod('yearly')} aria-pressed={period === 'yearly'} className={cn('rounded-full px-4 py-2 text-sm font-medium transition', period === 'yearly' ? 'bg-slate-100 text-slate-950 shadow-sm' : 'text-slate-500 hover:text-slate-800')}>Yearly <span className="ml-1 text-emerald-700">Save 20%</span></button></div></div>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-7"><div className="mx-auto grid max-w-[1040px] items-stretch gap-4 lg:grid-cols-2 lg:gap-6">
          <article className="flex flex-col rounded-[22px] border border-slate-200 bg-white p-5 shadow-[0_8px_24px_rgba(15,23,42,.045)] sm:p-6"><div className="flex items-start justify-between gap-3"><div><p className="text-[11px] font-semibold tracking-[0.16em] text-slate-500">FREE</p><h3 className="mt-2 text-xl font-semibold">Start building</h3><p className="mt-1 text-sm leading-5 text-slate-500">For your first store or project.</p></div>{plan === 'free' && <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-600">Current plan</span>}</div><p className="mt-5 text-[34px] font-semibold tracking-[-0.05em]">$0<span className="ml-1 text-sm font-normal tracking-normal text-slate-500">/ month</span></p>{credits && plan === 'free' && <div className="mt-1"><div className="flex justify-between text-xs text-slate-500"><span>AI credit usage</span><span>{creditsUsed(credits).toLocaleString()} / {credits.limit.toLocaleString()}</span></div><div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-emerald-500" style={{ width: `${creditUsage}%` }}/></div></div>}<div className="mt-4 space-y-2.5 border-t border-slate-100 pt-4 text-[13px] leading-5 text-slate-700">{freeFeatures.map((item) => <p key={item} className="flex gap-2.5"><CheckCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700"/><span>{item}</span></p>)}</div><div className="mt-auto pt-5"><div className="w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-center text-sm font-medium text-slate-500">{plan === 'free' ? 'You’re on Free' : 'Free plan'}</div></div></article>
          <article className="relative flex flex-col overflow-hidden rounded-[22px] border border-emerald-700/35 bg-white p-5 pt-0 shadow-[0_12px_34px_rgba(16,185,129,.12)] sm:p-6 sm:pt-0"><div className="-mx-5 mb-5 flex h-14 items-center justify-center rounded-t-[22px] bg-gradient-to-r from-emerald-800 via-emerald-600 to-teal-700 shadow-[inset_0_-1px_0_rgba(255,255,255,.2)] sm:-mx-6"><span className="text-xs font-bold uppercase tracking-[0.24em] text-white drop-shadow-sm">Most Popular</span></div><div className="flex items-start justify-between gap-3"><div><p className="text-[11px] font-semibold tracking-[0.16em] text-emerald-800">SELTRA PRO</p><h3 className="mt-2 text-xl font-semibold">For ambitious brands</h3><p className="mt-1 text-sm leading-5 text-slate-500">More reach, control, and room to grow.</p></div></div><p className="mt-5 text-[34px] font-semibold tracking-[-0.05em]">{period === 'monthly' ? '$15' : '$144'}<span className="ml-1 text-sm font-normal tracking-normal text-slate-500">/ {period === 'monthly' ? 'month' : 'year'}</span></p><p className="-mt-1 text-xs text-slate-500">{period === 'yearly' ? 'Billed annually, 20% savings' : 'Billed monthly'}</p><div className="mt-4 space-y-2.5 border-t border-slate-100 pt-4 text-[13px] leading-5 text-slate-700">{proFeatures.map((item) => <p key={item} className="flex gap-2.5"><CheckCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700"/><span>{item}</span></p>)}</div><div className="mt-auto pt-5"><button type="button" onClick={() => setReview(period)} disabled={plan === 'premium'} className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 py-3.5 text-sm font-semibold text-white shadow-sm shadow-emerald-900/10 transition-colors hover:bg-emerald-700 active:bg-emerald-800 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-emerald-500/30 disabled:cursor-default disabled:bg-emerald-100 disabled:text-emerald-800 disabled:shadow-none disabled:hover:bg-emerald-100">{plan === 'premium' ? 'Current plan' : 'Upgrade'}{plan !== 'premium' && <ArrowRight className="h-4 w-4"/>}</button>{plan !== 'premium' && <p className="mt-2 text-center text-xs text-slate-500">You review the price before paying.</p>}</div></article>
        </div></div>
      </motion.section>
    </motion.div>
    </>
  )
}

function ProjectLimitDialog({ open, info, onClose, onUpgrade }: {
  open: boolean
  info: { currentStoreCount?: number; maxStores?: number; plan?: 'free' | 'premium' }
  onClose: () => void
  onUpgrade: () => void
}) {
  const phone = usePhoneMotion()
  if (!open) return null
  const max = info.maxStores ?? (info.plan === 'premium' ? 3 : 1)
  const isFree = info.plan !== 'premium'
  const used = info.currentStoreCount ?? max
  // Phones get a bottom sheet that slides up and back down; wider screens keep the centred card, with no motion.
  return (
    <motion.div initial={phone ? { opacity: 0 } : false} animate={{ opacity: 1 }} exit={phone ? { opacity: 0, transition: { duration: 0.22 } } : undefined} transition={{ duration: 0.2 }} className="fixed inset-0 z-[80] grid place-items-center bg-slate-950/65 px-3 py-4 backdrop-blur-sm max-md:items-end max-md:p-0 sm:px-6 sm:py-8" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <motion.section initial={phone ? { y: '100%' } : false} animate={{ y: 0 }} exit={phone ? { y: '100%', transition: { duration: 0.24, ease: [0.32, 0.72, 0, 1] } } : undefined} transition={{ type: 'spring', stiffness: 340, damping: 34 }} role="dialog" aria-modal="true" aria-labelledby="project-cap-title" className="grid max-h-[min(720px,calc(100dvh-2rem))] w-full max-w-[980px] overflow-hidden rounded-[30px] border border-white/50 bg-[#f8faf8] text-slate-950 shadow-[0_32px_100px_rgba(0,0,0,.42)] max-md:flex max-md:max-h-[92dvh] max-md:flex-col max-md:rounded-b-none max-md:rounded-t-[28px] max-md:border-b-0 md:grid-cols-[0.92fr_1.08fr]">
        <div className="relative min-h-[220px] overflow-hidden bg-[#071b19] max-md:min-h-[190px] max-md:shrink-0 md:min-h-[590px]">
          <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_48%_43%,rgba(53,224,173,.26),transparent_40%),radial-gradient(ellipse_at_15%_80%,rgba(39,129,111,.28),transparent_48%),linear-gradient(155deg,#071a1b_0%,#0a2927_53%,#10261e_100%)]" />
          <svg aria-hidden="true" viewBox="0 0 620 760" preserveAspectRatio="xMidYMid slice" className="absolute inset-0 h-full w-full opacity-95">
            <defs><radialGradient id="project-limit-core" cx="50%" cy="50%" r="50%"><stop offset="0" stopColor="#e6fff7" stopOpacity=".96"/><stop offset=".14" stopColor="#70f2c8" stopOpacity=".88"/><stop offset=".4" stopColor="#24bf91" stopOpacity=".24"/><stop offset="1" stopColor="#24bf91" stopOpacity="0"/></radialGradient><linearGradient id="project-limit-orbit" x1="0" x2="1" y1="0" y2="1"><stop stopColor="#c7fff1" stopOpacity=".8"/><stop offset=".55" stopColor="#46d9ad" stopOpacity=".13"/><stop offset="1" stopColor="#d7fff4" stopOpacity=".64"/></linearGradient><filter id="project-limit-glow" x="-100%" y="-100%" width="300%" height="300%"><feGaussianBlur stdDeviation="12" result="blur"/><feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>
            <g fill="none" stroke="url(#project-limit-orbit)" strokeWidth="1.2"><ellipse cx="310" cy="340" rx="218" ry="92" transform="rotate(-26 310 340)" opacity=".66"/><ellipse cx="310" cy="340" rx="188" ry="136" transform="rotate(43 310 340)" opacity=".44"/><ellipse cx="310" cy="340" rx="246" ry="174" transform="rotate(-67 310 340)" opacity=".28"/><path d="M47 505 166 424l79 34 71-166 105 35 125-134M78 214l117 71 81-51 99 76 128-32" opacity=".38"/></g>
            <g fill="#8df6d4" opacity=".8"><circle cx="166" cy="424" r="3"/><circle cx="245" cy="458" r="3"/><circle cx="316" cy="292" r="3.5"/><circle cx="421" cy="327" r="3"/><circle cx="546" cy="193" r="3"/><circle cx="195" cy="285" r="2.5"/><circle cx="375" cy="310" r="2.5"/><circle cx="503" cy="310" r="2.5"/></g>
            <circle cx="310" cy="340" r="142" fill="url(#project-limit-core)" filter="url(#project-limit-glow)"/><g transform="translate(310 340)" filter="url(#project-limit-glow)"><circle r="58" fill="#0c2823" fillOpacity=".84" stroke="#95f8d9" strokeOpacity=".9" strokeWidth="1.5"/><path d="M-20-15h40v30h-40zM-42-8h22v16h-22zM20-8h22v16h-22zM-8-37h16v22H-8zM-8 15h16v22H-8z" fill="#36d6a5"/><path d="M-8-15 8-30v30L-8 15z" fill="#a0f7dc" fillOpacity=".85"/></g>
            <g fill="#d9fff3" opacity=".7"><circle cx="102" cy="154" r="1.5"/><circle cx="500" cy="486" r="1.7"/><circle cx="131" cy="597" r="1.3"/><circle cx="456" cy="113" r="1.4"/><circle cx="356" cy="593" r="1.2"/><circle cx="557" cy="590" r="1.3"/></g>
          </svg>
          <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-[#061412]/95 via-[#061412]/65 to-transparent px-6 pb-6 pt-24 sm:px-8 sm:pb-8"><div className="mb-3 flex items-center gap-2"><img src="/assets/brand/mark.png" alt="" className="h-6 w-6 object-contain"/><span className="text-[10px] font-semibold tracking-[0.2em] text-emerald-100/80">SELTRA / PRO</span></div><p className="max-w-sm text-2xl font-semibold leading-tight tracking-[-0.035em] text-white sm:text-[30px]">Build what you imagine. Keep growing.</p><p className="mt-2 max-w-sm text-sm leading-6 text-emerald-50/65">More room for your ideas, your projects, and what comes next.</p></div>
        </div>
        <div className="relative flex min-h-0 flex-col overflow-y-auto overscroll-contain px-6 py-6 max-md:flex-1 max-md:pb-0 sm:px-9 sm:py-8">
          <button type="button" onClick={onClose} aria-label="Close project limit dialog" className="absolute right-5 top-5 grid h-9 w-9 place-items-center rounded-full text-slate-500 transition hover:bg-slate-200/70 hover:text-slate-900"><X className="h-4 w-4" /></button>
          <p className="text-[11px] font-semibold tracking-[0.17em] text-emerald-700">{isFree ? 'SELTRA PRO' : 'YOUR WORKSPACE'}</p>
          <h2 id="project-cap-title" className="mt-4 max-w-md pr-8 text-[28px] font-semibold leading-[1.08] tracking-[-0.04em] sm:text-[36px]">{isFree ? 'Make room for your next big idea.' : 'Your workspace is full for now.'}</h2>
          <p className="mt-3 max-w-md text-sm leading-6 text-slate-600">{isFree ? 'Your free project is ready to grow. Move to Pro for more space, shared credits, and tools to keep building.' : `Your Pro plan includes ${max} projects. You can keep editing the projects you already have.`}</p>
          <div className="mt-7 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5"><div className="flex items-center justify-between gap-3"><div><p className="text-[10px] font-semibold uppercase tracking-[0.15em] text-slate-500">Your plan</p><p className="mt-2 text-base font-semibold">{isFree ? 'Free' : 'Pro'}</p></div><div className="text-right"><p className="text-[10px] font-semibold uppercase tracking-[0.15em] text-slate-500">Projects used</p><p className="mt-2 text-base font-semibold tabular-nums">{used} / {max}</p></div></div><div className="mt-4 h-1.5 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-emerald-500" style={{ width: `${Math.min(100, used / max * 100)}%` }}/></div></div>
          <ul className="mt-6 space-y-3.5 text-sm text-slate-700">{['Create up to 3 projects', 'One shared credit balance across projects', 'Custom domains and growing business tools'].map((item) => <li key={item} className="flex items-start gap-3"><span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-md bg-emerald-100 text-emerald-800"><CheckCheck className="h-3.5 w-3.5"/></span><span>{item}</span></li>)}</ul>
          {isFree && <div className="mt-auto pt-8 max-md:sticky max-md:bottom-0 max-md:-mx-6 max-md:mt-6 max-md:bg-[#f8faf8] max-md:px-6 max-md:pb-[max(1.25rem,env(safe-area-inset-bottom))] max-md:pt-3 max-md:shadow-[0_-12px_20px_rgba(248,250,248,.95)]"><button type="button" onClick={onUpgrade} className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 py-3.5 text-sm font-semibold text-white transition hover:bg-emerald-700">Upgrade <ArrowRight className="h-4 w-4" /></button></div>}
        </div>
      </motion.section>
    </motion.div>
  )
}

function FigmaImportDialog({ open, value, onChange, busy, needsConnect, waiting, onCancelWait, onClose, onSubmit }: {
  open: boolean
  value: string
  onChange: (value: string) => void
  busy: boolean
  needsConnect: boolean
  waiting: boolean
  onCancelWait: () => void
  onClose: () => void
  onSubmit: (value: string) => void | Promise<void>
}) {
  useEffect(() => {
    if (!open) return
    const handleKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape' && !busy) onClose() }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [open, busy, onClose])

  if (!open || typeof document === 'undefined') return null
  if (!FIGMA_IMPORT_ENABLED) return createPortal(
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <section role="dialog" aria-modal="true" aria-labelledby="figma-soon-title" aria-describedby="figma-soon-description" className="relative w-full max-w-sm rounded-2xl border border-white/10 bg-[#171a18] p-6 text-center text-white shadow-2xl">
        <button type="button" onClick={onClose} aria-label="Close" className="absolute right-3 top-3 grid h-8 w-8 place-items-center rounded-lg text-white/50 hover:bg-white/5 hover:text-white"><X className="h-4 w-4" /></button>
        <div className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-fuchsia-500/10 text-fuchsia-300"><Figma className="h-6 w-6" /></div>
        <p className="mt-4 text-xs font-semibold uppercase tracking-widest text-emerald-300">Coming in v5.1.0</p>
        <h2 id="figma-soon-title" className="mt-1.5 text-lg font-semibold">Figma import is on the way</h2>
        <p id="figma-soon-description" className="mt-2 text-sm leading-6 text-white/60">Soon you can paste a Figma link and Seltra will build from your design. For now, attach a screenshot of your design and describe what you want.</p>
        <button type="button" autoFocus onClick={onClose} className="mt-5 w-full rounded-xl bg-emerald-400 px-4 py-2.5 text-sm font-semibold text-[#082012] transition-colors hover:bg-emerald-300">Got it</button>
      </section>
    </div>,
    document.body,
  )
  return createPortal(
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose() }}>
      <section role="dialog" aria-modal="true" aria-labelledby="figma-import-title" aria-describedby="figma-import-description" className="w-full max-w-md rounded-2xl border border-white/10 bg-[#171a18] p-5 text-white shadow-2xl sm:p-6">
        <div className="mb-5 flex items-start gap-3">
          <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-fuchsia-500/10 text-fuchsia-300"><Figma className="h-5 w-5" /></div>
          <div className="min-w-0 flex-1">
            <h2 id="figma-import-title" className="text-lg font-semibold">Import from Figma</h2>
            <p id="figma-import-description" className="mt-1 text-sm leading-5 text-white/60">Paste a Figma link. Seltra reads the design and adds it to your draft.</p>
          </div>
          <button type="button" onClick={onClose} disabled={busy} aria-label="Close Figma import" className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-white/50 hover:bg-white/5 hover:text-white disabled:opacity-40"><X className="h-4 w-4" /></button>
        </div>
        <form onSubmit={(event) => { event.preventDefault(); void onSubmit(value.trim()) }} className="space-y-4">
          <label htmlFor="figma-design-url" className="block text-sm font-medium text-white/80">Figma design link</label>
          <input id="figma-design-url" type="url" required autoFocus maxLength={2000} value={value} onChange={(event) => onChange(event.target.value)} placeholder="https://www.figma.com/design/..." className="w-full rounded-xl border border-white/10 bg-[#101211] px-3.5 py-3 text-sm text-white outline-none placeholder:text-white/35 focus:border-emerald-400/60 focus:ring-2 focus:ring-emerald-400/15" />
          {needsConnect && !waiting && <p className="text-xs leading-5 text-white/50">First time only: Figma asks you to allow Seltra to view your designs.</p>}
          {waiting && <p className="text-xs leading-5 text-white/60">Finish in the Figma window. Seltra imports your design as soon as you allow it.</p>}
          <div className="flex justify-end gap-2 pt-1">
            <button type="button" onClick={waiting ? onCancelWait : onClose} disabled={busy && !waiting} className="rounded-xl px-4 py-2.5 text-sm font-medium text-white/65 hover:bg-white/5 hover:text-white disabled:opacity-40">Cancel</button>
            <button type="submit" disabled={busy || !value.trim()} className="inline-flex min-w-32 items-center justify-center gap-2 rounded-xl bg-emerald-400 px-4 py-2.5 text-sm font-semibold text-[#082012] transition-colors hover:bg-emerald-300 disabled:cursor-not-allowed disabled:opacity-50">
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}{waiting ? 'Waiting for Figma…' : busy ? 'Importing…' : needsConnect ? 'Connect Figma & import' : 'Import design'}
            </button>
          </div>
        </form>
      </section>
    </div>,
    document.body,
  )
}

/** The bell and the full page read one cached list, so they agree and update together. */
function useNotifications(tenantId: string | undefined, tick: number) {
  const path = `/api/v5/notifications${tenantId ? `?tenantId=${encodeURIComponent(tenantId)}` : ''}`
  const { data, loading, reload } = useTabData<NotificationRecord[]>(path, tick)
  const items = data ?? []
  const markAllRead = async () => {
    const { error } = await apiFetch<{ success: boolean }>(`/api/v5/notifications/read${tenantId ? `?tenantId=${encodeURIComponent(tenantId)}` : ''}`, { method: 'PATCH' })
    if (error) { toast.error(`Could not mark notifications as read: ${error}`); return }
    const readAt = new Date().toISOString()
    updateTabData<NotificationRecord[]>(path, (current) => current.map((item) => ({ ...item, readAt: item.readAt ?? readAt })))
  }
  return { items, loading, reload, markAllRead }
}

function NotificationsTab({ activeStore }: { activeStore: StoreData | null }) {
  const tenantId = storeIdOf(activeStore)
  const { items, loading, markAllRead } = useNotifications(tenantId, useMerchantActivityTick(tenantId, 'all'))
  return <NotificationsPage items={items} loading={loading} onMarkAllRead={() => void markAllRead()} />
}

function NotificationBell({ activeStore, tone = 'dark', runActive = false, tour = true }: { activeStore: StoreData | null; tone?: 'dark' | 'wash'; runActive?: boolean; tour?: boolean }) {
  const language = useDashboardLanguage()
  const [open, setOpen] = useState(false)
  const tenantId = storeIdOf(activeStore)
  // Live activity (a paid order, a status change, a payout) refreshes the bell at once; no timer.
  const { items, loading, reload, markAllRead } = useNotifications(tenantId, useMerchantActivityTick(tenantId, 'all'))
  // A finished run can add notices of its own.
  const runWasActiveRef = useRef(false)
  useEffect(() => {
    if (runActive) { runWasActiveRef.current = true; return }
    if (runWasActiveRef.current) { runWasActiveRef.current = false; void reload() }
  }, [runActive, reload])
  const rootRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const onDown = (event: PointerEvent) => { if (!rootRef.current?.contains(event.target as Node)) setOpen(false) }
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false) }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('pointerdown', onDown); document.removeEventListener('keydown', onKey) }
  }, [open])
  const unreadCount = items.filter((item) => !item.readAt).length

  return (
    <div ref={rootRef} className="notification-bell relative z-40">
      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        className={cn(
          'group relative grid h-10 w-10 place-items-center rounded-xl transition-colors',
          tone === 'wash'
            ? 'bg-[#1c1e1d] text-white shadow-[0_10px_24px_-14px_rgba(0,0,0,0.55)] hover:bg-[#111312]'
            : 'border border-white/10 bg-white/5 text-white/80 hover:bg-white/10 hover:text-white',
        )}
        aria-label={translateDashboardText('Open notifications', language)}
        data-tour={tour ? 'notifications' : undefined}
        aria-expanded={open}
      >
        <Bell className="h-4 w-4 origin-top transition-transform duration-300 group-hover:rotate-12" />
        {unreadCount > 0 && (
          <span className="absolute -right-1 -top-1 grid min-h-5 min-w-5 place-items-center rounded-full bg-[#22c55e] px-1 font-mono text-[10px] font-semibold text-white animate-in zoom-in">
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
      </button>
      {open && <NotificationPanel items={items} loading={loading} onMarkAllRead={() => void markAllRead()} onClose={() => setOpen(false)} />}
    </div>
  )
}

function AccountAvatarButton({ name, email, onOpenSettings, onOpenHelp, onSignOut }: {
  name: string
  email: string
  onOpenSettings: () => void
  onOpenHelp: () => void
  onSignOut: () => void
}) {
  const language = useDashboardLanguage()
  const tx = (value: string) => translateDashboardText(value, language)
  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  return (
    <div className="relative">
      <button type="button" onClick={() => setOpen((current) => !current)} aria-expanded={open} aria-haspopup="menu" aria-label={tx('Account menu')} className="grid h-11 w-11 place-items-center rounded-full">
        <InitialAvatar name={name} email={email} className="h-11 w-11 text-sm ring-2 ring-[#3ddc84]" />
      </button>
      {open && (
        <>
          <button type="button" aria-label={tx('Close account menu')} className="fixed inset-0 z-40 cursor-default bg-black/25" onClick={() => setOpen(false)} />
          <AccountMenu name={name} email={email} avatar={<InitialAvatar name={name} email={email} className="h-9 w-9 text-xs" />} onOpenSettings={onOpenSettings} onOpenHelp={onOpenHelp} onSignOut={onSignOut} onClose={close} tx={tx} />
        </>
      )}
    </div>
  )
}

function DashboardTopBar({
  user, activeStore, sidebarOpen, runActive, onToggleSidebar, onMenu, onOpenSettings, onOpenHelp, onSignOut,
}: {
  user: { name?: string; email?: string } | null
  activeStore: StoreData | null
  sidebarOpen: boolean
  runActive: boolean
  onToggleSidebar: () => void
  onMenu: () => void
  onOpenSettings: () => void
  onOpenHelp: () => void
  onSignOut: () => void
}) {
  const language = useDashboardLanguage()
  return (
    <>
      <div className="flex flex-shrink-0 items-center justify-between px-4 pb-1 pt-4 lg:hidden">
        <AccountAvatarButton
          name={user?.name || ''}
          email={user?.email || ''}
          onOpenSettings={onOpenSettings}
          onOpenHelp={onOpenHelp}
          onSignOut={onSignOut}
        />
        <div className="flex items-center gap-2">
          <NotificationBell activeStore={activeStore} runActive={runActive} tour={false} />
          <MobileMenuButton onClick={onMenu} />
        </div>
      </div>
      <div className="relative z-40 hidden flex-shrink-0 items-center justify-between px-4 py-3 lg:flex">
        <div className="flex items-center gap-2">
          {!sidebarOpen && (
            <button type="button" onClick={onToggleSidebar} className="grid h-10 w-10 place-items-center rounded-xl border border-white/10 bg-white/5 text-white" aria-label={translateDashboardText('Open sidebar', language)}>
              <PanelLeft className="h-4 w-4" />
            </button>
          )}
        </div>
        <NotificationBell activeStore={activeStore} runActive={runActive} />
      </div>
    </>
  )
}

function DashboardFrame({
  sidebarProps, mobileOpen, setMobileOpen, children, connection, pillDismissed, onDismissConnection, chatSkeleton, busy = false, streamDown = false,
}: {
  busy?: boolean
  streamDown?: boolean
  sidebarProps: SidebarSharedProps
  mobileOpen: boolean
  setMobileOpen: (open: boolean) => void
  children: React.ReactNode
  connection: LinkState
  pillDismissed: boolean
  onDismissConnection: () => void
  chatSkeleton: boolean
}) {
  const disconnected = connection !== 'online'
  return (
    <div className="dash-app flex h-dvh overflow-hidden">
      <SidebarDesktop {...sidebarProps} />
      {/* Keep the workbench fixed; other dashboard views scroll in this column. */}
      <div className={cn('dash-scroll relative h-full min-h-0 min-w-0 flex-1 overflow-x-hidden', chatSkeleton ? 'overflow-hidden' : 'overflow-y-auto')}>
        <div className={cn('relative flex w-full flex-col', chatSkeleton ? 'h-full min-h-0 overflow-hidden' : 'min-h-full max-lg:p-0 lg:p-2 lg:pl-2')}>
          {children}
          {disconnected && (chatSkeleton ? <div className="max-lg:hidden"><ConnectionCanvas /></div> : <div className="absolute inset-2 z-30 rounded-[28px] bg-[#141615]/80 max-lg:hidden" />)}
        </div>
      </div>
      {disconnected && !pillDismissed && <ConnectionPill state={connection} onDismiss={onDismissConnection} busy={busy} />}
      {/* Phones only: the event stream dropped while the network itself looks fine (app switch, carrier timeout). */}
      {!disconnected && streamDown && busy && <div className="lg:hidden"><ConnectionPill state="reconnecting" onDismiss={() => undefined} busy /></div>}
      <MobileSidebarDrawer
        open={mobileOpen}
        onClose={() => setMobileOpen(false)}
        user={sidebarProps.user}
        tab={sidebarProps.tab}
        setTab={(next) => { sidebarProps.setTab(next); setMobileOpen(false) }}
        onSignOut={sidebarProps.onSignOut}
        onNewStore={sidebarProps.onNewStore}
        conversations={sidebarProps.conversations}
        activeConversationId={sidebarProps.activeConversationId}
        onLoadConversation={(conversation) => { sidebarProps.onLoadConversation(conversation); setMobileOpen(false) }}
        onDeleteConversation={sidebarProps.onDeleteConversation}
      />
    </div>
  )
}

// ── Sidebar (desktop) ──────────────────────────────────────────────────────────
function SidebarDesktop({
  user, credits, onUpgrade, tab, setTab, onSignOut, onNewStore, open, onToggle,
  conversations, activeConversationId, onLoadConversation, onDeleteConversation, showCollapseControl = true, workbenchActive = false,
}: SidebarSharedProps) {
  const language = useDashboardLanguage()
  const tx = (text: string) => translateDashboardText(text, language)
  const [profileOpen, setProfileOpen] = useState(false)
  const [workspaceOpen, setWorkspaceOpen] = useState(true)
  const [historyOpen, setHistoryOpen] = useState(true)
  const [communityOpen, setCommunityOpen] = useState(false)
  // Tapping Join (or confirming a QR scan) counts as joined: the community card never comes back, on any device.
  const communityKey = `seltra:community-joined:${user?.id ?? ''}`
  const [communityJoinedLocally, setCommunityJoinedLocally] = useState(false)
  const savedCommunityJoined = user?.preferences?.communityJoined === true
  useEffect(() => {
    if (!user?.id) return
    const local = localStorage.getItem(communityKey)
    if (local) setCommunityJoinedLocally(true)
    // A join saved on this device that never reached the account (offline, closed tab) is sent again.
    if (local === 'pending' && !savedCommunityJoined) {
      void apiFetch('/api/v5/auth/preferences/dashboard', { method: 'PATCH', body: JSON.stringify({ preferences: { communityJoined: true } }) })
        .then(({ error }) => { if (!error) localStorage.setItem(communityKey, '1') }).catch(() => undefined)
    }
  }, [user?.id, savedCommunityJoined, communityKey])
  const communityJoined = communityJoinedLocally || savedCommunityJoined
  const markCommunityJoined = () => {
    setCommunityJoinedLocally(true)
    if (!user?.id) return
    localStorage.setItem(communityKey, 'pending')
    void apiFetch('/api/v5/auth/preferences/dashboard', { method: 'PATCH', body: JSON.stringify({ preferences: { communityJoined: true } }) })
      .then(({ error }) => { if (!error) localStorage.setItem(communityKey, '1') }).catch(() => undefined)
  }
  // Credits set aside by a running build are still the merchant's: they do not count towards "running low".
  const creditBalance = credits ? creditsLeft(credits) : 0
  const creditsLow = Boolean(credits && creditBalance <= credits.limit * 0.2)
  const isPro = user?.plan === 'premium'
  // Account, Billing and Domains live inside Settings; Get Help keeps its own page.
  const profileItems = [
    { id: 'settings', label: 'Settings', icon: Settings },
    { id: 'help', label: 'Get Help', icon: HelpCircle },
  ]

  return (
    <aside className={cn('dash-sidebar landing-menu h-dvh flex-shrink-0 flex-col overflow-hidden transition-[width] duration-200', workbenchActive && !open ? 'hidden' : 'hidden lg:flex', open ? 'w-[216px]' : 'w-[68px]')}>
      <div className={cn('flex h-[60px] flex-shrink-0 items-center', open ? 'justify-between px-3.5' : 'justify-center px-2')}>
        <img src={open ? '/assets/brand/logo.png' : '/assets/brand/mark.png'} alt="seltra" className={cn('object-contain', open ? 'h-7 w-auto' : 'h-7 w-7')} />
        {open && showCollapseControl && (
          <button type="button" onClick={onToggle} className="grid h-8 w-8 place-items-center rounded-lg text-white/55 transition-colors hover:bg-white/5 hover:text-white" aria-label={tx('Collapse sidebar')}>
            <PanelLeft className="h-4 w-4" />
          </button>
        )}
      </div>

      <div className={cn('pb-3', open ? 'px-3' : 'px-2')}>
        <button
          type="button"
          onClick={onNewStore}
          aria-label={tx('New store')}
          title={open ? undefined : tx('New store')}
          className={cn('flex w-full items-center justify-center gap-2 rounded-full border border-white/10 bg-white/[0.03] py-2.5 text-[13px] font-medium text-white transition-colors hover:bg-white/[0.06]', open ? 'px-3' : 'px-0')}
        >
          <Plus className="h-4 w-4 text-[#3ddc84]" />
          {open && tx('New store')}
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden scrollbar-none px-2.5 pb-2">
        {open && (
          <button
            type="button"
            onClick={() => setWorkspaceOpen((current) => !current)}
            className="flex w-full items-center justify-between px-2.5 py-2 text-[11px] font-medium uppercase tracking-[0.14em] text-white/40"
          >
            {tx('Workspace')}
            <ChevronDown className={cn('h-3.5 w-3.5 transition-transform', workspaceOpen ? '' : '-rotate-90')} />
          </button>
        )}
        {workspaceOpen && (open ? (
          <div className="mt-1 space-y-1">
            {NAV_TABS.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                aria-label={tx(item.label)}
                title={open ? undefined : tx(item.label)}
                data-nav={item.id}
                className={cn('dash-nav-item flex w-full items-center rounded-[10px] py-2 text-[13px] font-medium transition-colors', open ? 'gap-2.5 px-3' : 'justify-center px-0', tab === item.id && 'is-active')}
              >
                <LottieIcon name={item.id} fallback={item.icon} className="h-[16px] w-[16px] flex-shrink-0" />
                {open && tx(item.label)}
              </button>
            ))}
          </div>
        ) : (
          <TooltipProvider delayDuration={150}><Dock axis="y" size={32} magnification={42} distance={140} gap={4} className="-mx-2.5 gap-1 px-2.5" aria-label="Navigation">
            {NAV_TABS.map((item) => (
              <DockItem key={item.id} scaleContent={false}>
                <Tooltip><TooltipTrigger asChild><button
                  type="button"
                  onClick={() => setTab(item.id)}
                  aria-label={tx(item.label)}
                  data-nav={item.id}
                  className={cn('dash-nav-item flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] px-0 text-[13px] font-medium transition-colors duration-100', tab === item.id && 'is-active')}
                >
                  <item.icon className="h-4 w-4 flex-shrink-0" />
                  {open && tx(item.label)}
                </button></TooltipTrigger><TooltipContent side="right" sideOffset={10}>{tx(item.label)}</TooltipContent></Tooltip>
              </DockItem>
            ))}
          </Dock></TooltipProvider>
        ))}

        {open && (
          <>
            <button
              type="button"
              onClick={() => setHistoryOpen((current) => !current)}
              className="mt-5 flex w-full items-center justify-between px-2.5 py-2 text-[11px] font-medium uppercase tracking-[0.14em] text-white/40"
            >
              {tx('History')}
              <ChevronDown className={cn('h-3.5 w-3.5 transition-transform', historyOpen ? '' : '-rotate-90')} />
            </button>
            {historyOpen && (
              <div className="mt-1 space-y-0.5">
                {conversations.length === 0 ? (
                  <p className="px-2.5 py-1.5 text-[13px] leading-relaxed text-white/35">{tx('Your conversations will appear here.')}</p>
                ) : conversations.map((conv) => (
                  <div key={conv.id} className={cn('group relative flex items-center gap-1 rounded-xl px-1', activeConversationId === conv.id ? 'bg-white/10' : 'hover:bg-white/5')}>
                    <button
                      type="button"
                      onClick={() => onLoadConversation(conv)}
                      className="min-w-0 flex-1 px-2 py-2 text-left"
                    >
                      <div className="truncate text-[13px] text-white/80">{conv.title || tx('Conversation')}</div>
                    </button>
                    <details className="relative">
                      <summary className="grid h-7 w-7 cursor-pointer list-none place-items-center rounded-lg text-white/40 marker:content-none hover:bg-white/5 hover:text-white [&::-webkit-details-marker]:hidden" aria-label={`${tx('Conversation actions for')} ${conv.title}`}>
                        <MoreHorizontal className="h-4 w-4" />
                      </summary>
                      <div className="absolute right-0 top-8 z-20 w-28 overflow-hidden rounded-lg border border-white/10 bg-[#262826] py-1 shadow-xl">
                        <button type="button" onClick={(event) => { event.currentTarget.closest('details')?.removeAttribute('open'); onLoadConversation(conv) }} className="block w-full px-3 py-2 text-left text-xs text-white/80 hover:bg-white/5">{tx('Open')}</button>
                        <button type="button" onClick={() => onDeleteConversation(conv.id)} className="block w-full px-3 py-2 text-left text-xs text-white/80 hover:bg-white/5 hover:text-red-300">{tx('Delete')}</button>
                      </div>
                    </details>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>

      {open && credits && creditsLow && (
        <div className="credits-card-in flex-shrink-0 px-2.5 pb-2">
          <CreditsLimitCard credits={credits} isPro={isPro} onUpgrade={onUpgrade} tx={tx} />
        </div>
      )}
      {open && (
        <div className="flex-shrink-0 px-2.5 pb-2.5">
          {!communityJoined
            ? <CommunityCard onOpen={() => setCommunityOpen(true)} title={tx('Join the community')} subtitle={tx('The merchant community')} />
            : isPro
              ? <PerkCard kind="domain" title={tx('Claim your .com')} subtitle={tx('Make it truly yours')} onClick={() => setTab('domains')} />
              : <PerkCard kind="upgrade" title={tx('Upgrade to Pro')} subtitle={tx('Unlock more features')} onClick={onUpgrade} />}
        </div>
      )}
      <CommunityModal open={communityOpen} onClose={() => setCommunityOpen(false)} onJoined={markCommunityJoined} />
      {profileOpen && user && (
        <>
          <div className="fixed inset-0 z-40" onMouseDown={() => setProfileOpen(false)} aria-hidden="true" />
          <div className={cn('profile-pop fixed bottom-[64px] z-50 w-[200px] overflow-hidden rounded-2xl border border-white/10 bg-[#262826] p-1.5 shadow-[0_24px_60px_rgba(0,0,0,0.55)]', open ? 'left-2' : 'left-[76px]')}>
            <div className="px-2.5 pb-2.5 pt-2">
              <div className="truncate text-sm font-medium text-white">{user.name || 'Merchant'}</div>
              <div className="truncate text-[11px] text-white/45">{user.email}</div>
            </div>
            <button
              type="button"
              onClick={() => { setProfileOpen(false); if (isPro) setTab('billing'); else onUpgrade() }}
              className="agent-pill group/pill mb-1.5 flex w-full items-center justify-between gap-2 rounded-full py-1.5 pl-3.5 pr-1.5 text-left text-[13px] font-medium text-white"
            >
              <span>{isPro ? 'Seltra Pro' : tx('Upgrade to Pro')}</span>
              <span className="grid h-6 w-10 place-items-center rounded-full bg-[#22c55e] text-white transition-transform duration-300 group-hover/pill:translate-x-0.5">
                {isPro ? <Check className="h-3.5 w-3.5" /> : <ArrowRight className="h-3.5 w-3.5" />}
              </span>
            </button>
            <div className="space-y-0.5">
              {profileItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => { setTab(item.id); setProfileOpen(false) }}
                  className="flex w-full items-center gap-3 rounded-xl px-2.5 py-2.5 text-left text-sm text-white/75 transition-colors hover:bg-white/[0.06] hover:text-white"
                >
                  <item.icon className="h-4 w-4" />
                  <span>{tx(item.label)}</span>
                </button>
              ))}
              <button
                type="button"
                onClick={onSignOut}
                className="flex w-full items-center gap-3 rounded-xl px-2.5 py-2.5 text-left text-sm text-red-400 transition-colors hover:bg-red-500/10 hover:text-red-300"
              >
                <LogOut className="h-4 w-4" />
                <span>{tx('Log out')}</span>
              </button>
            </div>
          </div>
        </>
      )}

      {user && (
        <button
          type="button"
          onClick={() => setProfileOpen((current) => !current)}
          title={open ? undefined : user.name || tx('Account settings')}
          className={cn('flex flex-shrink-0 items-center border-t border-white/10 py-3 text-left', open ? 'gap-2.5 px-3' : 'justify-center px-2')}
          data-tour="account-settings"
        >
          <InitialAvatar name={user.name} email={user.email} className="border border-white/10" />
          {open && <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-white">{user.name || 'Merchant'}</span>}
        </button>
      )}
    </aside>
  )
}

// ── Mobile sidebar drawer ──────────────────────────────────────────────────────
function MobileSidebarDrawer({
  open, onClose, tab, setTab,
}: {
  open: boolean
  onClose: () => void
  user: SidebarSharedProps['user']
  tab: string
  setTab: (t: string) => void
  onSignOut: () => void
  onNewStore: () => void
  conversations: Conversation[]
  activeConversationId?: string
  onLoadConversation: (c: Conversation) => void
  onDeleteConversation: (id: string) => void
}) {
  const language = useDashboardLanguage()
  const tx = (text: string) => translateDashboardText(text, language)

  return (
    <BottomSheet open={open} onClose={onClose} title={tx('Workspace')}>
      <nav aria-label={tx('Workspace')}>
        {NAV_TABS.map((item) => (
          <button key={item.id} type="button" onClick={() => setTab(item.id)} aria-current={tab === item.id ? 'page' : undefined} className={cn('flex min-h-12 w-full items-center gap-3 border-b border-white/[0.05] py-3 text-left text-[15px] text-white/80', tab === item.id && 'text-white')}>
            <item.icon className="h-[18px] w-[18px] shrink-0 text-white/55" />
            <span className="flex-1">{tx(item.label)}</span>
            <ChevronRight className="h-4 w-4 text-white/35" />
          </button>
        ))}
        <button type="button" onClick={() => setTab('settings')} className={cn('flex min-h-12 w-full items-center gap-3 border-b border-white/[0.05] py-3 text-left text-[15px] text-white/80', tab === 'settings' && 'text-white')}>
          <Settings className="h-[18px] w-[18px] shrink-0 text-white/55" />
          <span className="flex-1">{tx('Settings')}</span>
          <ChevronRight className="h-4 w-4 text-white/35" />
        </button>
      </nav>
    </BottomSheet>
  )
}

// The tab the dock last showed, so a dock that mounts on another screen glides from there instead of appearing in place.
let lastDockIndex = 0

function MobileDock({ tab, onChange }: { tab: string; onChange: (next: string) => void }) {
  const items = [
    { id: 'home', label: 'Home', icon: Home },
    { id: 'library', label: 'My stores', icon: StoreIcon },
    { id: 'history', label: 'History', icon: LayoutGrid },
  ]
  const index = Math.max(0, items.findIndex((item) => item.id === tab))
  const [from] = useState(lastDockIndex)
  useEffect(() => { lastDockIndex = index }, [index])
  const moved = from !== index
  return (
    <nav className="mobile-dock pointer-events-none flex h-[4.5rem] shrink-0 items-center justify-center bg-transparent lg:hidden" aria-label="Mobile">
     <div className="pointer-events-auto relative grid h-14 w-[min(296px,calc(100%-2rem))] grid-cols-3 items-center rounded-full border border-white/10 bg-[#1b1d1c]/85 shadow-[0_10px_30px_rgba(0,0,0,0.45)] backdrop-blur-md">
      {/* One glass lens for the active tab: it glides to the next tab and stretches like liquid on the way. */}
      <motion.span
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 left-0 grid w-1/3 place-items-center"
        initial={{ x: `${from * 100}%` }}
        animate={{ x: `${index * 100}%` }}
        transition={{ type: 'spring', stiffness: 380, damping: 32, mass: 0.9 }}
      >
        <motion.span
          key={index}
          className="mobile-glass block h-11 w-[84px] rounded-full"
          initial={moved ? { scaleX: 1, scaleY: 1 } : false}
          animate={moved ? { scaleX: [1, 1.32, 0.96, 1], scaleY: [1, 0.86, 1.03, 1] } : { scaleX: 1, scaleY: 1 }}
          transition={{ duration: 0.5, times: [0, 0.38, 0.72, 1], ease: 'easeOut' }}
        />
      </motion.span>
      {items.map((item) => {
        const active = tab === item.id
        const Icon = item.icon
        return (
          <button key={item.id} type="button" onClick={() => { if (!active) phoneTransition(() => onChange(item.id), items.findIndex((entry) => entry.id === item.id) > index ? 'forward' : 'back') }} aria-label={item.label} aria-current={active ? 'page' : undefined} className="relative z-10 grid h-full place-items-center text-white">
            <span className={cn('grid h-11 w-[84px] place-items-center rounded-full transition-colors duration-200', active ? 'text-white' : 'text-white/70')}>
              <Icon className="h-5 w-5" strokeWidth={1.75} />
            </span>
          </button>
        )
      })}
     </div>
    </nav>
  )
}

function MobileMenuButton({ onClick, className }: { onClick: () => void; className?: string }) {
  return (
    <button type="button" onClick={onClick} aria-label="Open menu" className={cn('grid h-11 w-11 shrink-0 place-items-center rounded-full border border-white/15 text-white/85', className)}>
      <Menu className="h-5 w-5" />
    </button>
  )
}

function relativeAgo(iso?: string) {
  const date = safeDate(iso)
  if (!date) return ''
  const minutes = Math.max(0, Math.floor((Date.now() - date.getTime()) / 60000))
  if (minutes < 60) return minutes <= 1 ? 'Just now' : `${minutes} minutes ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return hours === 1 ? '1 hour ago' : `${hours} hours ago`
  const days = Math.floor(hours / 24)
  return days === 1 ? '1 day ago' : `${days} days ago`
}


function MobileScreenHeader({ title, query, onQuery, menu }: {
  title: string
  query: string
  onQuery: (value: string) => void
  menu: React.ReactNode
}) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <h1 className="min-w-0 shrink text-[clamp(1.35rem,6.5vw,1.75rem)] font-semibold leading-none tracking-[-0.03em]">{title}</h1>
      <label className="mobile-glass ml-auto flex h-11 w-[9.75rem] min-w-0 max-w-[9.75rem] flex-1 items-center gap-2 rounded-full px-3 text-white/90">
        <Search className="relative z-10 h-4 w-4 shrink-0" />
        <input value={query} onChange={(event) => onQuery(event.target.value)} placeholder="Search" aria-label="Search" className="relative z-10 w-full min-w-0 bg-transparent text-[15px] text-white outline-none placeholder:text-white/70" />
      </label>
      {menu}
    </div>
  )
}

function MobileHistoryScreen({
  conversations, onOpen, onDelete, onNew, onMenu,
}: {
  conversations: Conversation[]
  onOpen: (conversation: Conversation) => void
  onDelete: (conversationId: string) => void
  onNew: () => void
  onMenu: () => void
}) {
  const [query, setQuery] = useState('')
  const [chosen, setChosen] = useState<Conversation | null>(null)
  const shown = conversations.filter((conversation) => (conversation.title || 'Conversation').toLowerCase().includes(query.trim().toLowerCase()))
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-[#1c1c1c] px-4 pb-4 pt-4 text-white">
      <MobileScreenHeader title="History" query={query} onQuery={setQuery} menu={<MobileMenuButton onClick={onMenu} className="mobile-glass" />} />
      <div className="mt-6 min-h-0 flex-1 overflow-y-auto">
        {shown.length === 0 ? (
          <div className="grid h-full place-items-center px-6 text-center">
            <div>
              <span className="mx-auto grid h-16 w-16 place-items-center rounded-2xl bg-gradient-to-br from-[#a78bfa] to-[#7c3aed] text-white shadow-lg">
                <MessageSquare className="h-7 w-7" />
              </span>
              <p className="mt-4 text-[15px] text-white/80">Your conversations will appear here.</p>
            </div>
          </div>
        ) : shown.map((conversation) => (
          <div key={conversation.id} className="flex items-center gap-1 border-b border-white/[0.04]">
            <button type="button" onClick={() => onOpen(conversation)} className="min-w-0 flex-1 py-4 text-left">
              <span className="block truncate text-[15px]">{conversation.title || 'Conversation'}</span>
              <span className="mt-0.5 block text-[13px] text-white/40">{relativeAgo(conversation.updated_at || conversation.created_at)}</span>
            </button>
            <button type="button" aria-label="Conversation options" aria-haspopup="menu" onClick={() => setChosen(conversation)} className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-white/45 active:bg-white/10">
              <MoreHorizontal className="h-4 w-4" />
            </button>
          </div>
        ))}
      </div>
      <button type="button" onClick={onNew} className="mx-auto mt-3 inline-flex h-11 items-center gap-2 rounded-full border border-white/15 px-5 text-sm text-white/90">
        <Plus className="h-4 w-4" /> New chat
      </button>
      {chosen && <ConversationActions title={chosen.title || 'Conversation'} onOpen={() => onOpen(chosen)} onDelete={() => onDelete(chosen.id)} onClose={() => setChosen(null)} />}
    </div>
  )
}

function MobileStoresScreen({
  stores, owner, onOpen, onNew, onMenu,
}: {
  stores: StoreData[]
  owner: string
  onOpen: (store: StoreData) => void
  onNew: () => void
  onMenu: () => void
}) {
  const [query, setQuery] = useState('')
  const needle = query.trim().toLowerCase()
  const rows = stores.flatMap((store) => store.apps?.length
    ? store.apps.map((app) => {
        const blueprintName = typeof app.blueprint?.appName === 'string' ? app.blueprint.appName.trim() : ''
        const appName = app.name.trim()
        const name = (!appName || /^seltra app$|^app \d+$/i.test(appName)) && blueprintName ? blueprintName : appName || store.name
        return { ...store, name, updatedAt: app.updatedAt || store.updatedAt, dashboardApp: app }
      })
    : [store])
    .filter((store) => store.name.toLowerCase().includes(needle))
    .sort((a, b) => (safeDate(b.updatedAt)?.getTime() ?? 0) - (safeDate(a.updatedAt)?.getTime() ?? 0))
  const who = owner.trim().split(/\s+/)[0] || 'You'
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-[#1b1b1b] px-4 pb-3 pt-4 text-white">
      <MobileScreenHeader title="My stores" query={query} onQuery={setQuery} menu={<MobileMenuButton onClick={onMenu} className="mobile-glass" />} />
      <div className="mt-7 min-h-0 flex-1 space-y-5 overflow-y-auto">
        {rows.length === 0 ? (
          <p className="px-1 py-10 text-center text-sm text-white/45">{needle ? 'No stores match that search.' : 'Stores you build will show up here.'}</p>
        ) : rows.map((store) => {
          const when = relativeAgo(store.updatedAt || store.createdAt)
          return (
            <div key={store.dashboardApp ? `${store.id}:${store.dashboardApp.coreAppId}` : store.id ?? store.slug} role="button" tabIndex={0} onClick={() => onOpen(store)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onOpen(store) } }} className="flex w-full cursor-pointer items-center gap-3.5 text-left">
              <StoreThumb store={store} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[16px] font-medium leading-tight">{store.name}</span>
                <span className="mt-1 block truncate text-[13px] text-white/40">{when ? `${who} · ${when}` : who}</span>
              </span>
              <span className="mobile-glass grid h-9 w-9 shrink-0 place-items-center rounded-full text-white/90">
                <MoreHorizontal className="relative z-10 h-4 w-4" />
              </span>
            </div>
          )
        })}
      </div>
      <button type="button" onClick={onNew} className="mobile-glass mx-auto mt-3 inline-flex h-11 items-center gap-2 rounded-full px-5 text-[15px] text-white">
        <Plus className="relative z-10 h-4 w-4" /> <span className="relative z-10">New store</span>
      </button>
    </div>
  )
}

// ── Empty state ────────────────────────────────────────────────────────────────
function storeInitials(store: StoreData) {
  const words = (store.canonical?.brandName || store.name).trim().split(/\s+/).filter(Boolean)
  return words.length > 1
    ? words.slice(0, 2).map((word) => word[0]).join('').toUpperCase()
    : (words[0]?.slice(0, 2) || 'S').toUpperCase()
}

function userInitials(name: string, email: string) {
  const label = name.trim() || email.split('@')[0]?.trim() || 'U'
  const words = label.split(/\s+/).filter(Boolean)
  const first = Array.from(words[0] || 'U')[0] || 'U'
  const last = words.length > 1 ? Array.from(words[words.length - 1])[0] || '' : ''
  return `${first}${last}`.toUpperCase()
}

function InitialAvatar({ name, email, className }: { name: string; email: string; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn('inline-grid h-8 w-8 flex-shrink-0 place-items-center rounded-full bg-[#148754] text-[11px] font-semibold tracking-wide text-white', className)}
    >
      {userInitials(name, email)}
    </span>
  )
}

function storeCover(store: StoreData) {
  const snapshot = store.dashboardApp?.heroSnapshotUrl || store.heroSnapshotUrl
  if (store.dashboardApp) return imageUrl(snapshot)
  const productImage = store.products?.flatMap((product) => product.images ?? []).find((image) => imageUrl(image?.url))?.url
  return imageUrl(snapshot)
    || imageUrl(store.canonical?.heroImageUrl)
    || imageUrl(store.heroSource)
    || imageUrl(productImage)
    || imageUrl(store.canonical?.logoUrl)
}

const storePreviewCache = new Map<string, string>()

function previewKey(slug: string, shape: 'square' | 'wide') {
  return `${shape}:${slug}`
}

function readStorePreview(slug: string, shape: 'square' | 'wide') {
  const key = previewKey(slug, shape)
  const cached = storePreviewCache.get(key)
  if (cached) return cached
  try {
    const saved = sessionStorage.getItem(`seltra:thumb:v3:${key}`)
    if (saved) {
      storePreviewCache.set(key, saved)
      return saved
    }
  } catch {
    /* Private mode can block session storage; the still is kept in memory. */
  }
  return null
}

function saveStorePreview(slug: string, shape: 'square' | 'wide', url: string) {
  const key = previewKey(slug, shape)
  storePreviewCache.set(key, url)
  try { sessionStorage.setItem(`seltra:thumb:v3:${key}`, url) } catch { /* The in-memory still is enough. */ }
}

function solidColor(el: Element | null | undefined) {
  if (!el) return ''
  const color = el.ownerDocument.defaultView?.getComputedStyle(el).backgroundColor ?? ''
  return !color || color === 'transparent' || color === 'rgba(0, 0, 0, 0)' ? '' : color
}

function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number) {
  const words = text.split(/\s+/).filter(Boolean)
  const lines: string[] = []
  let line = ''
  for (const word of words) {
    const next = line ? `${line} ${word}` : word
    if (line && ctx.measureText(next).width > maxWidth) {
      lines.push(line)
      line = word
    } else {
      line = next
    }
  }
  if (line) lines.push(line)
  return lines
}

function paintStorePreview(doc: Document, shape: 'square' | 'wide') {
  if (!doc.getElementById('seltra-thumb-still')) {
    const style = doc.createElement('style')
    style.id = 'seltra-thumb-still'
    style.textContent = '*,*::before,*::after{animation:none!important;transition:none!important}.seltra-hero,.seltra-hero *{opacity:1!important;transform:none!important}'
    doc.head.appendChild(style)
  }
  const hero = doc.querySelector('.seltra-hero') ?? doc.body
  const view = doc.defaultView
  if (!view) return null
  const heading = hero.querySelector('h1')
  const action = hero.querySelector('a, button')
  const title = (heading?.textContent || '').replace(/\s+/g, ' ').trim()
  if (!title) return null
  const cta = (action?.textContent || '').replace(/\s+/g, ' ').trim()
  const titleStyle = heading ? view.getComputedStyle(heading) : null
  const actionStyle = action ? view.getComputedStyle(action) : null
  const fontFamily = (titleStyle?.fontFamily || 'sans-serif').replace(/"/g, '')
  const width = shape === 'wide' ? 720 : 320
  const height = 320
  const canvas = doc.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.fillStyle = solidColor(hero.querySelector('.store-hero-gradient-card')) || solidColor(hero) || solidColor(doc.body) || '#f7f7f5'
  ctx.fillRect(0, 0, width, height)
  // The tile is a 64px square with a 16px corner, so the name and button stay in the middle.
  const maxW = 188
  let titleSize = 64
  ctx.font = `700 ${titleSize}px ${fontFamily}`
  let titleLines = wrapLines(ctx, title, maxW)
  while ((titleLines.length > 3 || titleLines.length * titleSize * 1.08 > 168) && titleSize > 36) {
    titleSize -= 4
    ctx.font = `700 ${titleSize}px ${fontFamily}`
    titleLines = wrapLines(ctx, title, maxW)
  }
  const titleLH = titleSize * 1.08
  const ctaH = cta ? 46 : 0
  const gap = cta ? 22 : 0
  const blockH = titleLines.length * titleLH + gap + ctaH
  let y = (height - blockH) / 2
  ctx.fillStyle = titleStyle?.color || '#171717'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'top'
  ctx.font = `700 ${titleSize}px ${fontFamily}`
  for (const line of titleLines) {
    ctx.fillText(line, width / 2, y)
    y += titleLH
  }
  if (cta && action) {
    y += gap
    const label = cta.length > 18 ? `${cta.slice(0, 16)}…` : cta
    ctx.font = `600 18px ${fontFamily}`
    const btnW = Math.min(maxW, Math.max(ctx.measureText(label).width + 40, 132))
    const x = (width - btnW) / 2
    ctx.fillStyle = solidColor(action) || '#171717'
    ctx.beginPath()
    ctx.roundRect(x, y, btnW, ctaH, ctaH / 2)
    ctx.fill()
    ctx.fillStyle = actionStyle?.color || '#ffffff'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(label, width / 2, y + ctaH / 2)
  }
  return canvas.toDataURL('image/png')
}

function StoreThumb({ store, variant = 'tile' }: { store: StoreData; variant?: 'tile' | 'banner' }) {
  const cover = storeCover(store)
  const shape = variant === 'banner' ? 'wide' : 'square'
  const [failed, setFailed] = useState(false)
  // The painted still renders the legacy /store/<slug> page, which knows nothing about V5 apps and only ever says
  // "This V5 app is not published yet". A V5 app shows its real snapshot (or its initials) instead, never that still.
  const isV5App = Boolean(store.dashboardApp)
  const [shot, setShot] = useState<string | null>(() => (isV5App ? null : readStorePreview(store.slug, shape)))
  useEffect(() => {
    if ((cover && !failed) || shot || isV5App) return
    let cancel = false
    let tries = 0
    const frame = document.createElement('iframe')
    frame.tabIndex = -1
    frame.setAttribute('aria-hidden', 'true')
    frame.title = ''
    frame.style.cssText = 'position:fixed;left:-4000px;top:0;width:390px;height:720px;opacity:0;pointer-events:none;border:0'
    const paint = () => {
      if (cancel || !frame.isConnected) return
      const doc = frame.contentDocument
      if (!doc?.body) return
      try {
        const url = paintStorePreview(doc, shape)
        if (!url && tries < 5) {
          tries += 1
          window.setTimeout(paint, 220)
          return
        }
        if (url) {
          saveStorePreview(store.slug, shape, url)
          setShot(url)
        }
      } catch {
        /* A still could not be drawn; the box keeps its calm placeholder. */
      }
      frame.remove()
    }
    const finish = () => {
      if (cancel) return
      const href = frame.contentWindow?.location?.href || ''
      if (!href.includes('/store/')) return
      const doc = frame.contentDocument
      const ready = doc?.fonts?.ready
      if (ready && typeof ready.then === 'function') ready.then(paint).catch(paint)
      else window.setTimeout(paint, 80)
    }
    frame.addEventListener('load', finish)
    document.body.appendChild(frame)
    frame.src = `/store/${encodeURIComponent(store.slug)}?still=1`
    return () => {
      cancel = true
      frame.remove()
    }
  }, [store.slug, cover, failed, shot, shape, isV5App])
  const image = (cover && !failed) ? cover : shot
  const frameClass = variant === 'banner'
    ? 'absolute inset-0 block h-full w-full overflow-hidden bg-[#f7f7f5]'
    : 'relative block h-[50px] w-20 shrink-0 overflow-hidden rounded-[10px] bg-[#f7f7f5]'
  return (
    <span className={frameClass} aria-hidden="true">
      {image ? (
        <img src={image} alt="" draggable={false} onError={() => setFailed(true)} className={`block h-full w-full object-cover ${image === shot ? 'object-center' : 'object-top'}`} />
      ) : (
        <span className="grid h-full w-full place-items-center bg-[#f6f7f6] text-[12px] font-semibold text-[#148754]">{storeInitials(store)}</span>
      )}
    </span>
  )
}

/** A project that began as a chat or a plan and has no app yet is a conversation, not a store. */
function isConversationOnly(store: StoreData) {
  return store.canonical?.conversationOnly === true
}

function storeStatusLabel(store: StoreData) {
  if (store.dashboardApp) {
    const app = store.dashboardApp
    if (app.publishedUrl || ['published', 'deployed'].includes(app.status.toLowerCase())) return 'Published'
    if (app.version > 0 || Boolean(app.previewUrl) || app.status.toLowerCase() === 'preview_ready') return 'Draft'
    if (['building', 'pending', 'failed'].includes(app.status.toLowerCase())) return 'Pending'
    return 'Pending'
  }
  if (store.storeUrl) return 'Published'
  if (store.storefrontCode || store.manifest) return 'Draft'
  return 'Pending'
}

// Snapshots this tab has already shown. Coming back to the list must paint them at once, not fade them in again over
// a placeholder.
const shownCovers = new Set<string>()

function ProjectCardPreview({ store, cover }: {
  store: StoreData
  cover: string
}) {
  const [loadedCover, setLoadedCover] = useState(() => (shownCovers.has(cover) ? cover : ''))
  const [failedCover, setFailedCover] = useState('')
  const loaded = Boolean(cover) && (loadedCover === cover || shownCovers.has(cover))
  const showImage = Boolean(cover) && failedCover !== cover
  const markLoaded = () => { shownCovers.add(cover); setLoadedCover(cover) }

  return (
    <div className="absolute inset-0 flex items-center justify-center overflow-hidden bg-[#101211]">
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-gradient-to-br from-indigo-700/70 via-violet-700/60 to-sky-600/60"
      />
      {/* Initials stand in only when there is no snapshot; while one loads, the quiet backdrop is enough. */}
      {!showImage && <span aria-hidden="true" className="text-4xl font-semibold tracking-widest text-white/80">
        {storeInitials(store)}
      </span>}
      {showImage && (
        <Image
          ref={(img) => { if (img?.complete && img.naturalWidth > 0 && !loaded) markLoaded() }}
          src={cover}
          alt={`${store.name} project preview`}
          fill
          unoptimized
          loading="eager"
          sizes="(max-width: 768px) 50vw, 320px"
          onLoad={markLoaded}
          onError={() => setFailedCover(cover)}
          className={`absolute inset-0 h-full w-full object-cover object-top ${shownCovers.has(cover) ? '' : 'transition-opacity'} ${loaded ? 'opacity-100' : 'opacity-0'}`}
        />
      )}
    </div>
  )
}

// Kept outside the home screen, which is rebuilt every time the merchant returns to it.
let settledGreeting: { userId: string; text: string } | null = null

function EmptyState({
  input, setInput, send, sending, name, email = '', userId, merchantProfile, onAttach, pendingAttachment, onClearAttachment, coreFiles = [], onRemoveCoreFile, onMoveCoreFile, figmaImport = null, onRemoveFigma, onMobileNav,
  builderMode = 'build', onBuilderModeChange, onOpenCoreComposer,
  stores, storesLoading = false, sidebarOpen, onToggleSidebar, onMenu, onUpgrade, onOpenBilling, showUpgrade, onOpenSettings, onOpenHelp, onSignOut, activeStore, onOpenStore, onWarmStore, onSeeAllStores,
  announcementVisible, onDismissAnnouncement, runActive = false, creditsStrip,
}: {
  creditsStrip?: React.ReactNode
  input: string; setInput: (v: string) => void; send: () => void
  userId: string
  email?: string
  onMobileNav?: (tab: string) => void
  merchantProfile?: { businessType?: string; businessName?: string; storeName?: string; whatYouSell?: string; basedIn?: string } | null
  sending: boolean; name: string; onAttach: (f: File) => void
  pendingAttachment?: PendingAttachment | null; onClearAttachment?: () => void
  coreFiles?: File[]; onRemoveCoreFile?: (name: string) => void; onMoveCoreFile?: (index: number) => void
  figmaImport?: FigmaImportItem | null; onRemoveFigma?: () => void
  builderMode?: 'build' | 'plan' | 'chat'; onBuilderModeChange?: (mode: 'build' | 'plan' | 'chat') => void
  onOpenCoreComposer?: (option?: 'files' | 'figma') => void
  stores: StoreData[]
  storesLoading?: boolean
  sidebarOpen: boolean
  onToggleSidebar: () => void
  onMenu: () => void
  onUpgrade: () => void
  onOpenBilling: () => void
  showUpgrade: boolean
  onOpenSettings: () => void
  onOpenHelp: () => void
  onSignOut: () => void
  activeStore: StoreData | null
  onOpenStore: (store: StoreData) => void
  onWarmStore?: (store: StoreData) => void
  onSeeAllStores: () => void
  announcementVisible?: boolean
  onDismissAnnouncement?: () => void
  runActive?: boolean
}) {
  const language = useDashboardLanguage()
  const tx = (text: string) => translateDashboardText(text, language)
  const [library, setLibrary] = useState<'recents' | 'stores'>('recents')
  const [query, setQuery] = useState('')
  const [recentIds, setRecentIds] = useState<string[]>([])
  const [recentViews, setRecentViews] = useState<Record<string, string>>({})
  const [clockNow, setClockNow] = useState(() => Date.now())
  const [composerMenu, setComposerMenu] = useState<'attachments' | 'mode' | null>(null)
  const [recording, setRecording] = useState(false)
  const [voicePaused, setVoicePaused] = useState(false)
  const voicePausedRef = useRef(false)
  const [voiceTranscript, setVoiceTranscript] = useState('')
  const [voiceInterim, setVoiceInterim] = useState('')
  const recognitionRef = useRef<VoiceRecognitionLike | null>(null)
  const voiceBaseRef = useRef('')
  const voiceFinalRef = useRef('')
  const audioStreamRef = useRef<MediaStream | null>(null)
  const audioContextRef = useRef<AudioContext | null>(null)
  const analyserRef = useRef<AnalyserNode | null>(null)
  const waveformFrameRef = useRef<number | null>(null)
  const [waveformLevels, setWaveformLevels] = useState<number[]>(Array.from({ length: 48 }, () => 0.08))
  const builderFilesInputRef = useRef<HTMLInputElement>(null)
  const composerRef = useRef<HTMLTextAreaElement>(null)
  const modeButtonRef = useRef<HTMLButtonElement>(null)
  const attachmentsButtonRef = useRef<HTMLButtonElement>(null)
  const modeMenuMeasureRef = useRef<HTMLDivElement>(null)
  const attachmentsMenuMeasureRef = useRef<HTMLDivElement>(null)
  const [portalReady, setPortalReady] = useState(false)
  const [composerMenuPosition, setComposerMenuPosition] = useState<{ top: number; left: number; maxHeight: number } | null>(null)
  useEffect(() => { setPortalReady(true) }, [])
  useEffect(() => {
    if (!composerMenu) { setComposerMenuPosition(null); return }
    const updatePosition = () => {
      const button = composerMenu === 'attachments' ? attachmentsButtonRef.current : modeButtonRef.current
      if (!button) return
      const rect = button.getBoundingClientRect()
      const menuWidth = composerMenu === 'attachments' ? 240 : 256
      const desiredHeight = composerMenu === 'attachments' ? 156 : 220
      const availableAbove = rect.top - 16
      const availableBelow = window.innerHeight - rect.bottom - 16
      const opensAbove = availableBelow < desiredHeight && availableAbove > availableBelow
      const availableHeight = Math.max(0, opensAbove ? availableAbove : availableBelow)
      const maxHeight = Math.min(260, desiredHeight, availableHeight)
      const preferredTop = opensAbove ? rect.top - maxHeight - 8 : rect.bottom + 8
      const top = Math.max(8, Math.min(preferredTop, Math.max(8, window.innerHeight - maxHeight - 8)))
      const fittedWidth = Math.min(menuWidth, window.innerWidth - 16)
      const composerRect = button.closest('[data-tour="main-composer"]')?.getBoundingClientRect()
      const preferredLeft = composerMenu === 'attachments'
        ? rect.left
        : window.innerWidth < 640 && composerRect
          ? composerRect.right - fittedWidth - 8
          : rect.right - fittedWidth
      const left = Math.max(8, Math.min(preferredLeft, window.innerWidth - fittedWidth - 8))
      setComposerMenuPosition({ top, left, maxHeight })
    }
    updatePosition()
    window.addEventListener('resize', updatePosition)
    window.addEventListener('scroll', updatePosition, true)
    return () => {
      window.removeEventListener('resize', updatePosition)
      window.removeEventListener('scroll', updatePosition, true)
    }
  }, [composerMenu])
  const firstName = name?.trim().split(/\s+/)[0] || ''
  const [greetingContext, setGreetingContext] = useState<{ hour: number; seed: string } | null>(null)
  useEffect(() => {
    const now = new Date()
    const localDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
    setGreetingContext({ hour: now.getHours(), seed: `${userId || 'guest'}:${localDate}` })
  }, [userId])
  useEffect(() => {
    setRecentIds(readRecentStoreIds())
    setRecentViews(readRecentStoreViews())
  }, [stores])
  // Keeps "Edited 12 minutes ago" honest while the home screen stays open.
  useEffect(() => {
    const timer = window.setInterval(() => setClockNow(Date.now()), 60_000)
    return () => window.clearInterval(timer)
  }, [])
  useEffect(() => {
    const el = composerRef.current
    if (!el) return
    el.style.height = '22px'
    el.style.height = `${Math.min(Math.max(el.scrollHeight, 22), 160)}px`
  }, [input])
  const preferredStoreId = activeStore?.id || activeStore?.slug || readPreferredStoreId()
  const projectCards = stores.flatMap((store) => store.apps?.length
    ? store.apps.map((app) => {
        const blueprintName = typeof app.blueprint?.appName === 'string' ? app.blueprint.appName.trim() : ''
        const appName = app.name.trim()
        const name = (!appName || /^seltra app$|^app \d+$/i.test(appName)) && blueprintName ? blueprintName : appName || store.name
        return { ...store, name, updatedAt: app.updatedAt, dashboardApp: app }
      })
    : [store]).sort((a, b) => {
      const aPreferred = a.id === preferredStoreId || a.slug === preferredStoreId
      const bPreferred = b.id === preferredStoreId || b.slug === preferredStoreId
      return Number(bPreferred) - Number(aPreferred)
    })
  const filtered = projectCards.filter((store) => store.name.toLowerCase().includes(query.trim().toLowerCase()))
  const viewed = recentIds
    .map((id) => filtered.find((store) => store.id === id || store.slug === id))
    .filter((store): store is StoreData => Boolean(store))
  const visibleStores = library === 'recents' ? (viewed.length > 0 ? viewed.slice(0, 3) : filtered.slice(0, 3)) : filtered
  const libraryTitle = tx(library === 'stores' ? 'My stores' : viewed.length > 0 ? 'Recently viewed' : 'Recent stores')
  const stopWaveform = () => {
    if (waveformFrameRef.current !== null) cancelAnimationFrame(waveformFrameRef.current)
    waveformFrameRef.current = null
    audioStreamRef.current?.getTracks().forEach((track) => track.stop())
    audioStreamRef.current = null
    analyserRef.current = null
    const context = audioContextRef.current
    audioContextRef.current = null
    if (context && context.state !== 'closed') void context.close()
    setWaveformLevels(Array.from({ length: 48 }, () => 0.08))
  }
  const startWaveform = async () => {
    if (!navigator.mediaDevices?.getUserMedia) return
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      audioStreamRef.current = stream
      const context = new AudioContext()
      audioContextRef.current = context
      const analyser = context.createAnalyser()
      analyser.fftSize = 256
      analyser.smoothingTimeConstant = 0.78
      context.createMediaStreamSource(stream).connect(analyser)
      analyserRef.current = analyser
      const samples = new Uint8Array(analyser.frequencyBinCount)
      let lastUpdate = 0
      const draw = (time: number) => {
        if (!analyserRef.current) return
        analyserRef.current.getByteFrequencyData(samples)
        if (time - lastUpdate > 45) {
          lastUpdate = time
          const count = 48
          const next = Array.from({ length: count }, (_, index) => {
            const bin = Math.min(samples.length - 1, Math.floor((index / count) * samples.length * 0.72))
            return Math.max(0.07, Math.min(1, samples[bin] / 190))
          })
          setWaveformLevels(next)
        }
        waveformFrameRef.current = requestAnimationFrame(draw)
      }
      waveformFrameRef.current = requestAnimationFrame(draw)
    } catch {
      toast.error('Allow microphone access to show the live voice waveform.')
    }
  }
  useEffect(() => () => {
    if (waveformFrameRef.current !== null) cancelAnimationFrame(waveformFrameRef.current)
    audioStreamRef.current?.getTracks().forEach((track) => track.stop())
    const context = audioContextRef.current
    if (context && context.state !== 'closed') void context.close()
  }, [])
  const startVoiceRecognition = () => {
    const SpeechRecognition = voiceRecognitionConstructor()
    if (!SpeechRecognition) { setRecording(false); setVoicePaused(false); toast.error('Voice input is not available in this browser.'); return }
    const recognition = new SpeechRecognition()
    recognition.lang = navigator.language || 'en-US'; recognition.interimResults = true; recognition.continuous = true
    recognition.onresult = (event) => {
      const finalParts: string[] = []; const interimParts: string[] = []
      for (let index = event.resultIndex ?? 0; index < event.results.length; index += 1) {
        const result = event.results[index]; const text = result[0]?.transcript.trim()
        if (!text) continue
        if (result.isFinal) finalParts.push(text); else interimParts.push(text)
      }
      if (finalParts.length) { voiceFinalRef.current = [voiceFinalRef.current, ...finalParts].filter(Boolean).join(' '); setVoiceTranscript(voiceFinalRef.current) }
      setVoiceInterim(interimParts.join(' '))
    }
    recognition.onerror = (event) => { const reason = voiceErrorMessage(event.error); if (reason) toast.error(reason) }
    recognition.onend = () => { recognitionRef.current = null; if (recording && !voicePausedRef.current) { setRecording(false); stopWaveform() } }
    recognitionRef.current = recognition
    try { recognition.start(); setRecording(true); voicePausedRef.current = false; setVoicePaused(false); void startWaveform() } catch { setRecording(false); toast.error('Could not start voice input.') }
  }
  const toggleVoice = () => {
    if (recording) { void settleVoice(recognitionRef.current, true); stopWaveform(); setRecording(false); voicePausedRef.current = false; setVoicePaused(false); return }
    voiceBaseRef.current = input.trim(); voiceFinalRef.current = ''; setVoiceTranscript(''); setVoiceInterim(''); startVoiceRecognition()
  }
  const pauseVoice = () => { voicePausedRef.current = true; setVoicePaused(true); recognitionRef.current?.stop(); stopWaveform() }
  const resumeVoice = () => { voicePausedRef.current = false; setVoicePaused(false); startVoiceRecognition() }
  const cancelVoice = () => { voicePausedRef.current = false; void settleVoice(recognitionRef.current, false); recognitionRef.current = null; stopWaveform(); setRecording(false); setVoicePaused(false); setVoiceTranscript(''); setVoiceInterim(''); voiceFinalRef.current = '' }
  const sendVoice = async () => {
    const active = recognitionRef.current
    if (active instanceof RecordedVoiceRecognition) { recognitionRef.current = null; stopWaveform(); await settleVoice(active, true) }
    const next = [voiceBaseRef.current, voiceFinalRef.current, voiceInterim].filter(Boolean).join(' ').trim()
    if (next) setInput(next)
    cancelVoice()
    void send()
  }
  const industry = usableProfileValue(activeStore?.businessType) || usableProfileValue(activeStore?.storeDNA?.industry) || usableProfileValue(merchantProfile?.businessType) || 'online retail'
  const businessName = usableProfileValue(activeStore?.name) || usableProfileValue(merchantProfile?.storeName) || usableProfileValue(merchantProfile?.businessName) || 'your business'
  const productFocus = usableProfileValue(merchantProfile?.whatYouSell) || industry
  const profileLocation = usableProfileValue(merchantProfile?.basedIn)
  const location = profileLocation ? ` for customers in ${profileLocation}` : ''
  const starterPrompts = [
    `Create a polished ${industry} storefront for ${businessName}${location}, focused on ${productFocus}.`,
    `Build a starter catalog of ${productFocus} with clear product descriptions and pricing.`,
    `Design a homepage and product pages that make ${businessName} stand out${location}.`,
    `Set up checkout, delivery details, and a welcome message for ${businessName}.`,
  ]
  const hasProjects = stores.length > 0 || Boolean(activeStore && !isConversationOnly(activeStore))
  // Said once: it waits for the name and the stores, then stays the same however often this screen is rebuilt.
  const greetingReady = Boolean(greetingContext && userId && !storesLoading)
  const [greetingWasShown] = useState(() => Boolean(settledGreeting))
  const greeting = greetingReady && greetingContext
    ? getGreeting({ firstName, hasProjects, hour: greetingContext.hour, seed: greetingContext.seed })
    : settledGreeting && settledGreeting.userId === userId ? settledGreeting.text : ''
  useEffect(() => {
    if (greetingReady && userId) settledGreeting = { userId, text: greeting }
  }, [greetingReady, userId, greeting])

  return (
    <div className="relative flex h-full min-h-0 w-full flex-1 flex-col lg:h-auto lg:min-h-full">
      <header className="relative z-30 flex shrink-0 items-center justify-between bg-[#141615] px-4 py-3 lg:hidden">
        <AccountAvatarButton name={name} email={email} onOpenSettings={onOpenSettings} onOpenHelp={onOpenHelp} onSignOut={onSignOut} />
        <MobileMenuButton onClick={onMenu} />
      </header>
      <div className="agent-home-sheet relative min-h-0 flex-1 overflow-y-auto lg:m-0 lg:overflow-visible lg:rounded-none lg:bg-transparent">
      <Aurora tone="hero" />

      {/* Block 1 — hero: fills the viewport on desktop and keeps the white composer clear of the dark panel */}
      <section className="relative z-20 flex w-full min-h-0 flex-col items-center pb-2 lg:min-h-[max(32rem,calc(100dvh_-_1rem_-_77px_-_9dvh))] lg:pb-0">
        <div className="absolute inset-x-0 top-0 z-40 hidden w-full px-8 pt-6 lg:block">
          <div className="grid w-full grid-cols-[1fr_auto_1fr] items-center gap-3">
            <div className="flex items-center gap-2">
              {!sidebarOpen && (
                <button type="button" onClick={onToggleSidebar} className="grid h-10 w-10 place-items-center rounded-xl bg-[#1c1e1d] text-white" aria-label="Open sidebar">
                  <PanelLeft className="h-4 w-4" />
                </button>
              )}
            </div>
            <div className="flex justify-center">
              {showUpgrade && (
                <button
                  type="button"
                  onClick={onUpgrade}
                  className="inline-flex items-center gap-2.5 group rounded-full py-1.5 pl-4 pr-1.5 text-[13px] font-medium agent-pill text-white"
                >
                  Upgrade to Pro
                  <span className="grid h-7 w-10 place-items-center rounded-full bg-[#22c55e] text-white">
                    <ArrowRight className="h-3.5 w-3.5 transition-transform duration-300 group-hover:translate-x-0.5" />
                  </span>
                </button>
              )}
              {!showUpgrade && <ProPlanBadge onClick={onOpenBilling} />}
            </div>
            <div className="flex justify-end">
              <NotificationBell activeStore={activeStore} tone="wash" runActive={runActive} />
            </div>
          </div>
        </div>

        {announcementVisible && onDismissAnnouncement && (
          <div className="relative z-30 w-full shrink-0 pt-4 lg:pt-16">
            <WhatsNewBanner onDismiss={onDismissAnnouncement} />
          </div>
        )}

        <div className="relative z-20 flex w-full flex-col items-center px-4 pt-8 sm:px-6 lg:pt-[21dvh]">
          <div className="flex w-full max-w-[640px] flex-col items-center">
            {showUpgrade && (
              <button
                type="button"
                onClick={onUpgrade}
                className="mb-6 inline-flex items-center gap-2 group rounded-full py-1.5 pl-3.5 pr-1.5 text-[13px] font-medium agent-pill text-white lg:hidden"
              >
                Upgrade to Pro
                <span className="grid h-7 w-10 place-items-center rounded-full bg-[#22c55e] text-white">
                  <ArrowRight className="h-3.5 w-3.5 transition-transform duration-300 group-hover:translate-x-0.5" />
                </span>
              </button>
            )}
            {!showUpgrade && <ProPlanBadge className="mb-6 lg:hidden" onClick={onOpenBilling} />}
            <div className="flex max-w-full flex-col items-center justify-center gap-3 text-center lg:flex-row">
              <img src="/assets/brand/mark.png" alt="" className="h-9 w-9 flex-none object-contain lg:h-8 lg:w-8" />
              <h1 className="dashboard-greeting flex min-w-0 items-center justify-center text-balance text-center text-[1.65rem] font-semibold leading-tight tracking-[-0.03em] whitespace-normal lg:text-[clamp(1.25rem,2.1vw,1.75rem)] lg:tracking-[-0.02em] lg:whitespace-nowrap">
                <span key={greeting} className={greeting && !greetingWasShown ? 'greeting-fade-in min-w-0' : 'min-w-0'}>
                  {greeting || '\u00a0'}
                </span>
              </h1>
            </div>

            {creditsStrip && <div className="-mb-8 mt-8 w-full empty:hidden lg:hidden">{creditsStrip}</div>}
            <div className="landing-composer-halo landing-composer-halo--crisp mt-8 w-full lg:mt-9" data-tour="main-composer">
              <div className="landing-prompt group relative flex min-h-[96px] w-full flex-col overflow-visible px-4 pb-3 pt-4 text-left">
                {pendingAttachment && <div className="relative z-10 mb-3"><PendingImageChip attachment={pendingAttachment} onRemove={onClearAttachment} /></div>}
                {figmaImport && <div className="relative z-10 mb-3 flex w-full"><FigmaImportCard item={figmaImport} onRemove={onRemoveFigma} /></div>}
                {coreFiles.length > 0 && <div className="relative z-10 mb-3 flex w-full flex-wrap gap-2">{coreFiles.map((file, index) => <CoreAttachmentChip key={`${file.name}-${index}`} file={file} onRemove={() => onRemoveCoreFile?.(file.name)} onMoveEarlier={index > 0 && onMoveCoreFile ? () => onMoveCoreFile(index) : undefined} />)}</div>}
                {!recording && <div className={cn('relative z-10 w-full', !input && !hasProjects && 'min-h-[44px] sm:min-h-[22px]')}>
                  {!input && !hasProjects && <TypewriterPlaceholder prompts={NEW_USER_PLACEHOLDERS.map(tx)} typingSpeed={35} deleteSpeed={18} pauseDuration={1600} active className="pointer-events-none absolute inset-x-0 top-0 z-0 text-[15px] leading-[22px] text-neutral-400" />}
                  <textarea
                    ref={composerRef}
                    value={input}
                    onPaste={(e) => { const files = filesFromTransfer(e.clipboardData); if (stagePromptFiles(files, onOpenCoreComposer)) e.preventDefault() }}
                    onDragOver={(e) => { if (Array.from(e.dataTransfer.types).includes('Files')) e.preventDefault() }}
                    onDrop={(e) => { const files = filesFromTransfer(e.dataTransfer); if (stagePromptFiles(files, onOpenCoreComposer)) e.preventDefault() }}
                    onChange={(e) => setInput(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send() } }}
                    rows={1}
                    placeholder={hasProjects ? tx('Describe a new store to build…') : ''}
                    aria-label={tx('Describe the store you want to build')}
                    enterKeyHint="send"
                    className={cn(
                      'composer-textarea composer-textarea-light relative z-10 m-0 block w-full resize-none overflow-y-auto whitespace-pre-wrap break-words border-0 bg-transparent p-0 text-[15px] leading-[22px] text-neutral-900 shadow-none outline-none ring-0 focus:border-0 focus:outline-none focus:ring-0',
                    )}
                    style={{ height: 22, minHeight: 22, maxHeight: 160, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}
                  />
                </div>}
                {recording ? <div className="relative z-10 mt-3 flex min-h-20 w-full items-center gap-3 rounded-2xl border border-emerald-700/20 bg-white px-3 py-2 shadow-sm" aria-label={voicePaused ? 'Voice recording paused' : 'Voice recording'}>
                  <button type="button" onClick={cancelVoice} aria-label={tx('Cancel voice recording')} title={tx('Discard recording')} className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-neutral-500 hover:bg-neutral-100"><X size={19} /></button>
                  <div className="min-w-0 flex-1"><div className="flex items-center gap-2"><Mic size={15} className={voicePaused ? 'text-neutral-400' : 'text-red-500'} /><span className="text-xs font-medium text-neutral-500">{tx(voicePaused ? 'Recording paused' : 'Listening')}</span><div className="ml-auto flex h-6 min-w-0 flex-1 items-center justify-end gap-[2px] overflow-hidden pl-3" aria-label={tx('Live microphone waveform')} role="img">{waveformLevels.map((level,index) => <span key={index} className="w-[3px] shrink-0 rounded-full bg-emerald-600/80 transition-[height] duration-75" style={{height:`${Math.max(2, Math.round(level * (voicePaused ? 12 : 22)))}px`}} />)}</div></div><p className="mt-1 min-h-5 break-words text-sm text-neutral-800" aria-live="polite">{voicePaused ? ([voiceTranscript, voiceInterim].filter(Boolean).join(' ') || tx('Pause here, then continue when ready.')) : tx('Transcribing...')}</p></div>
                  <button type="button" onClick={voicePaused ? resumeVoice : pauseVoice} aria-label={tx(voicePaused ? 'Continue recording' : 'Pause recording')} className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-neutral-500 hover:bg-neutral-100">{voicePaused ? <ArrowRight size={18} /> : <span className="h-3.5 w-3.5 rounded-sm bg-current" />}</button><button type="button" onClick={sendVoice} aria-label={tx('Use voice transcript')} className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-emerald-500 text-white"><Send size={18} /></button>
                </div> : <div className="relative z-10 mt-3 flex h-10 shrink-0 items-center justify-between sm:h-8">
                  <div className="relative"><button ref={attachmentsButtonRef} type="button" data-tour="attachments" onClick={() => setComposerMenu((current) => current === 'attachments' ? null : 'attachments')} className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-full border border-[rgba(0,0,0,0.08)] bg-white text-neutral-400 transition-all duration-200 hover:-translate-y-0.5 hover:border-emerald-600/25 hover:bg-emerald-50 hover:text-emerald-700 hover:shadow-md active:translate-y-0 active:scale-95 sm:h-8 sm:w-8" title="Attachments and imports" aria-label={composerMenu === 'attachments' ? 'Close attachments menu' : 'Attachments and imports'} aria-expanded={composerMenu === 'attachments'}>
                    {composerMenu === 'attachments' ? <X className="h-4 w-4" strokeWidth={2} /> : <Plus className="h-4 w-4" strokeWidth={2} />}
                  </button>{portalReady && typeof document !== 'undefined' && createPortal(<div ref={attachmentsMenuMeasureRef} style={{ position: 'fixed', top: composerMenu === 'attachments' && composerMenuPosition ? composerMenuPosition.top : 8, left: composerMenu === 'attachments' && composerMenuPosition ? composerMenuPosition.left : -10000, maxHeight: composerMenu === 'attachments' && composerMenuPosition ? composerMenuPosition.maxHeight : undefined, visibility: composerMenu === 'attachments' && composerMenuPosition ? 'visible' : 'hidden', pointerEvents: composerMenu === 'attachments' ? 'auto' : 'none' }} className="z-[1000] w-60 max-w-[calc(100vw-1rem)] overflow-y-auto rounded-xl border border-black/10 bg-white p-1 text-neutral-800 shadow-xl"><button type="button" onClick={() => { builderFilesInputRef.current?.removeAttribute('accept'); builderFilesInputRef.current?.click() }} className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm hover:bg-neutral-100"><Paperclip className="h-4 w-4" /> Attach files</button><button type="button" onClick={() => { builderFilesInputRef.current?.setAttribute('accept','image/*'); builderFilesInputRef.current?.click() }} className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm hover:bg-neutral-100"><ImageIcon className="h-4 w-4" /> Attach image</button><button type="button" onClick={() => { setComposerMenu(null); onOpenCoreComposer?.('figma') }} className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm hover:bg-neutral-100"><Figma className="h-4 w-4 text-fuchsia-600" /> Import from Figma</button><input ref={builderFilesInputRef} type="file" multiple className="hidden" onChange={(e) => { const files = Array.from(e.target.files ?? []); if (!files.length) return; (window as Window & { __seltraBuilderFiles?: File[] }).__seltraBuilderFiles = files; onOpenCoreComposer?.('files'); setComposerMenu(null); e.currentTarget.value = '' }} /></div>, document.body)}</div>
                  <div className="flex h-10 items-center gap-1 sm:h-8 sm:gap-2">
                    <div className="relative"><button ref={modeButtonRef} type="button" onClick={() => setComposerMenu((current) => current === 'mode' ? null : 'mode')} className={cn('inline-flex h-9 items-center gap-1 rounded-full px-2 text-[13px] font-medium transition-colors sm:h-8 sm:px-3 sm:text-[14px]', composerMenu === 'mode' ? 'bg-neutral-100 text-neutral-900' : 'text-neutral-500 hover:bg-neutral-50 hover:text-neutral-800')} aria-expanded={composerMenu === 'mode'}>{builderMode === 'plan' ? 'Plan' : builderMode === 'chat' ? 'Chat' : 'Build'} <ChevronDown className={cn('h-3.5 w-3.5 transition-transform duration-200', composerMenu === 'mode' && 'rotate-180')} strokeWidth={2} /></button>{portalReady && typeof document !== 'undefined' && createPortal(<div ref={modeMenuMeasureRef} style={{ position: 'fixed', top: composerMenu === 'mode' && composerMenuPosition ? composerMenuPosition.top : 8, left: composerMenu === 'mode' && composerMenuPosition ? composerMenuPosition.left : -10000, maxHeight: composerMenu === 'mode' && composerMenuPosition ? composerMenuPosition.maxHeight : undefined, visibility: composerMenu === 'mode' && composerMenuPosition ? 'visible' : 'hidden', pointerEvents: composerMenu === 'mode' ? 'auto' : 'none' }} className="z-[1000] w-64 max-w-[calc(100vw-1rem)] overflow-y-auto rounded-xl border border-black/10 bg-white p-1 text-neutral-800 shadow-xl shadow-black/10">{([{mode:'build',title:'Build',description:'Make changes directly',icon:Wrench},{mode:'chat',title:'Chat',description:'Ask anything, explore ideas',icon:MessageSquare},{mode:'plan',title:'Plan',description:'Detailed spec for complex builds',icon:ListTodo}] as const).map(({mode,title,description,icon:ModeIcon})=><button key={mode} type="button" onClick={() => { onBuilderModeChange?.(mode); setComposerMenu(null) }} className={cn('flex w-full items-start gap-2.5 rounded-lg px-3 py-2.5 text-left transition-colors', builderMode===mode ? 'bg-neutral-100' : 'hover:bg-neutral-100')}><ModeIcon className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600"/><span className="min-w-0 flex-1"><span className="flex items-center gap-2 text-sm font-medium">{title}{mode==='chat'&&<span className="rounded-full bg-blue-100 px-2 py-0.5 text-[10px] font-semibold text-blue-700">Free</span>}</span><span className="mt-0.5 block text-xs text-neutral-500">{description}</span></span>{builderMode===mode&&<Check className="mt-0.5 h-4 w-4 text-emerald-600"/>}</button>)}</div>, document.body)}</div>
                    <button type="button" data-tour="voice" onClick={toggleVoice} className={`flex h-10 w-10 items-center justify-center rounded-full sm:h-8 sm:w-8 ${recording ? 'text-red-500' : 'text-neutral-400 hover:text-neutral-700'}`} title="Voice to text" aria-label={recording ? 'Stop voice transcription' : 'Voice to text'}><Mic className={`h-[18px] w-[18px] ${recording ? 'animate-pulse' : ''}`} strokeWidth={2} /></button>
                    <button
                      type="button"
                      onClick={send}
                      disabled={sending || pendingAttachment?.uploading || (!input.trim() && !pendingAttachment && coreFiles.length === 0 && !figmaImport)}
                      className="flex h-10 w-10 items-center justify-center rounded-full bg-[#22c55e] text-white transition-colors hover:bg-[#16a34a] disabled:opacity-40 sm:h-8 sm:w-8"
                      title="Build store"
                    >
                      {sending ? (
                        <span className="block h-3.5 w-3.5 animate-spin rounded-full border-2 border-white/30 border-t-white" />
                      ) : (
                        <img src="/seltra/icons/send.png" alt="" className="h-4 w-4 object-contain" />
                      )}
                    </button>
                  </div>
                </div>}
                {sending && <p role="status" className="mt-2 text-center text-xs font-medium text-neutral-500 lg:hidden">{tx('Starting your request…')}</p>}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Block 2 — dark panel sits below the composer; only a peek shows on first load */}
      <div className="relative z-10 mt-4 w-full px-4 pb-8 max-lg:hidden sm:mt-0 sm:px-12">
        {storesLoading ? (
          <section className="rounded-[32px] bg-[#161817] px-4 py-5 text-white sm:px-6 sm:py-6" aria-label={tx('Loading stores')}>
            <div className="flex flex-wrap items-center justify-between gap-3"><div className="h-9 w-40 animate-pulse rounded-full bg-black/25" /><div className="h-10 w-full animate-pulse rounded-full bg-white/[0.06] sm:w-auto sm:min-w-[200px]" /></div>
            <div className="mt-4 flex items-center justify-between px-1"><div className="h-4 w-28 animate-pulse rounded bg-white/10" /><div className="h-8 w-16 animate-pulse rounded-xl bg-white/[0.06]" /></div>
            <div className="mt-4 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {[0, 1, 2].map((item) => <div key={item} className="overflow-hidden rounded-2xl bg-[#242624]"><div className="h-36 animate-pulse bg-white/[0.06] sm:h-[168px]" /><div className="px-3.5 py-3"><div className="h-4 w-32 animate-pulse rounded bg-white/10" /><div className="mt-2 h-3 w-24 animate-pulse rounded bg-white/[0.06]" /></div></div>)}
            </div>
          </section>
        ) : stores.length === 0 ? (
          <section className="rounded-[32px] bg-[#161817] px-4 py-5 text-white sm:px-6 sm:py-6">
            <h2 className="px-1 text-base font-semibold">{tx('Getting started')}</h2>
            <div className="mt-4 grid gap-3 md:grid-cols-2 md:gap-4">
              {starterPrompts.map((desc, index) => (
                <button
                  key={index}
                  type="button"
                  onClick={() => setInput(desc)}
                  className="rounded-2xl bg-[#242624] px-4 py-4 text-left transition-colors hover:bg-[#2c2e2c]"
                >
                  <div className="flex items-start gap-3.5">
                    <span className="mt-0.5 grid h-9 w-9 flex-shrink-0 place-items-center rounded-xl bg-black/35 text-white">
                      <Sparkles className="h-4 w-4" />
                    </span>
                    <span>
                      <span className="block text-sm font-semibold">{tx(index === 0 ? `Build a ${industry} store` : ['Build your catalog', 'Design your storefront', 'Set up store operations'][index - 1])}</span>
                      <span className="mt-1 block text-[13px] leading-relaxed text-white/55">{desc}</span>
                    </span>
                  </div>
                </button>
              ))}
            </div>
          </section>
        ) : (
          <section className="rounded-[32px] bg-[#161817] px-4 py-5 text-white sm:px-6 sm:py-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1 rounded-full bg-black/25 p-1">
                <button type="button" onClick={() => setLibrary('recents')} className={cn('rounded-full px-3.5 py-1.5 text-[13px] font-medium', library === 'recents' ? 'bg-[#2c2e2c] text-white' : 'text-white/55')}>{tx('Recents')}</button>
                <button type="button" onClick={() => setLibrary('stores')} className={cn('rounded-full px-3.5 py-1.5 text-[13px] font-medium', library === 'stores' ? 'bg-[#2c2e2c] text-white' : 'text-white/55')}>{tx('My stores')}</button>
              </div>
              <label className="mobile-glass flex h-10 w-full items-center gap-2 rounded-full border border-white/20 px-3 text-white/80 sm:w-auto sm:min-w-[200px]">
                <Search className="relative z-10 h-4 w-4" />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={tx('Search')}
                  aria-label={tx('Search')}
                  className="relative z-10 w-full bg-transparent text-sm text-white outline-none placeholder:text-white/70"
                />
              </label>
            </div>
            <div className="mt-4 flex items-center justify-between px-1">
              <h2 className="text-[15px] font-semibold">{libraryTitle}</h2>
              <button type="button" onClick={onSeeAllStores} className="rounded-xl border border-white/10 px-3 py-1.5 text-[13px] text-white/80 transition-colors hover:bg-white/5">{tx('See all')}</button>
            </div>
            {visibleStores.length === 0 ? (
              <p className="px-1 py-8 text-sm text-white/45">{tx('No stores match that search.')}</p>
            ) : (
              <div className={cn('mt-4 grid gap-4', library === 'recents' ? 'md:grid-cols-2 xl:grid-cols-3' : 'sm:grid-cols-2 xl:grid-cols-3')}>
                {visibleStores.map((store) => {
                  const cover = storeCover(store)
                  const viewedAt = library === 'recents' ? (recentViews[store.id ?? ''] ?? recentViews[store.slug]) : undefined
                  const timeLabel = viewedAt ? activityLabel('Viewed', viewedAt, clockNow) : editedLabel(store.updatedAt, clockNow)
                  const timeTitle = safeDate(viewedAt ?? store.updatedAt)?.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
                  return (
                    <button key={store.dashboardApp ? `${store.id}:${store.dashboardApp.coreAppId}` : store.id ?? store.slug} type="button" onClick={() => onOpenStore(store)} onPointerEnter={() => onWarmStore?.(store)} onFocus={() => onWarmStore?.(store)} className="overflow-hidden rounded-2xl bg-[#242624] text-left transition-colors hover:bg-[#2c2e2c] max-sm:[&:nth-child(n+2)]:hidden">
                      <div className="relative h-36 overflow-hidden bg-[#f6f7f6] sm:h-[168px]">
                        {store.dashboardApp && cover ? <ProjectCardPreview store={store} cover={cover} /> : (
                          <StoreThumb store={store} variant="banner" />
                        )}
                        <span className="absolute bottom-3 left-3 rounded-md bg-[#123024] px-2 py-1 text-[11px] font-medium text-[#b7f7cf]">{storeStatusLabel(store)}</span>
                      </div>
                      <div className="px-3.5 py-3">
                        <div className="truncate text-[14px] font-semibold">{store.name}</div>
                        <div className="mt-0.5 truncate text-[12px] text-white/45" title={timeTitle}>{timeLabel || `${store.slug}.seltra.co`}</div>
                      </div>
                    </button>
                  )
                })}
              </div>
            )}
          </section>
        )}
      </div>
      </div>
      {onMobileNav && <MobileDock tab="home" onChange={onMobileNav} />}
    </div>
  )
}

/** Same pill as "Upgrade to Pro", shown once the account has Pro (paid, granted or exempt). */
function ProPlanBadge({ className, onClick }: { className?: string; onClick?: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn('inline-flex items-center gap-2.5 rounded-full py-1.5 pl-4 pr-1.5 text-[13px] font-medium agent-pill text-white', className)}
      title="You are on the Pro plan. Open billing"
    >
      Seltra Pro
      <span className="grid h-7 w-10 place-items-center rounded-full bg-[#22c55e] text-white">
        <Check className="h-3.5 w-3.5" />
      </span>
    </button>
  )
}

// ── Chat input ─────────────────────────────────────────────────────────────────
function ChatInput({ input, setInput, send, sending, onAttach, compact = false, pendingAttachment, onClearAttachment, coreFiles = [], onRemoveCoreFile, onMoveCoreFile, figmaImport = null, onRemoveFigma, selectionChips = [], onClearSelection, variant = 'default', placeholder, busy = false, onStop, builderMode = 'build', onBuilderModeChange, onOpenCoreComposer }: {
  input: string; setInput: (v: string) => void; send: () => void
  sending: boolean; onAttach: (f: File) => void; compact?: boolean
  pendingAttachment?: PendingAttachment | null
  onClearAttachment?: () => void
  figmaImport?: FigmaImportItem | null
  onRemoveFigma?: () => void
  coreFiles?: File[]
  onRemoveCoreFile?: (name: string) => void
  onMoveCoreFile?: (index: number) => void
  selectionChips?: Array<{ key: string; label: string }>
  onClearSelection?: () => void
  variant?: 'default' | 'chat'
  placeholder?: string
  busy?: boolean
  onStop?: () => void
  builderMode?: 'build' | 'plan' | 'chat'
  onBuilderModeChange?: (mode: 'build' | 'plan' | 'chat') => void
  onOpenCoreComposer?: (option?: 'files' | 'figma') => void
}) {
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const [modeOpen, setModeOpen] = useState(false)
  const [attachmentsOpen, setAttachmentsOpen] = useState(false)
  const [recording, setRecording] = useState(false)
  const [voicePaused, setVoicePaused] = useState(false)
  const [voiceFinal, setVoiceFinal] = useState('')
  const [voiceInterim, setVoiceInterim] = useState('')
  const [waveformLevels, setWaveformLevels] = useState<number[]>(Array.from({ length: 48 }, () => 0.08))
  const recognitionRef = useRef<VoiceRecognitionLike | null>(null)
  const voiceBaseRef = useRef('')
  const voiceFinalRef = useRef('')
  const voicePausedRef = useRef(false)
  const voiceStreamRef = useRef<MediaStream | null>(null)
  const audioContextRef = useRef<AudioContext | null>(null)
  const analyserRef = useRef<AnalyserNode | null>(null)
  const waveformFrameRef = useRef<number | null>(null)
  const builderFilesInputRef = useRef<HTMLInputElement>(null)
  const attachmentsButtonRef = useRef<HTMLButtonElement>(null)
  const modeButtonRef = useRef<HTMLButtonElement>(null)
  const [floatingMenuPosition, setFloatingMenuPosition] = useState<{ top: number; left: number; width: number; maxHeight: number } | null>(null)

  useEffect(() => {
    const open = variant === 'chat' && (attachmentsOpen || modeOpen)
    const anchor = attachmentsOpen ? attachmentsButtonRef.current : modeButtonRef.current
    if (!open || !anchor) {
      setFloatingMenuPosition(null)
      return
    }
    const updatePosition = () => {
      const rect = anchor.getBoundingClientRect()
      const menuWidth = attachmentsOpen ? 240 : 256
      const menuHeight = attachmentsOpen ? 176 : 196
      const availableAbove = rect.top - 16
      const availableBelow = window.innerHeight - rect.bottom - 16
      const opensAbove = availableBelow < menuHeight && availableAbove > availableBelow
      const availableHeight = Math.max(0, opensAbove ? availableAbove : availableBelow)
      const maxHeight = Math.min(menuHeight, availableHeight)
      // Stay inside the chat column: with the sidebar open or the preview closed the column changes width,
      // and a menu wider than it must never spill over the sidebar or the preview.
      const column = (anchor.closest('.workbench-composer') as HTMLElement | null)?.getBoundingClientRect()
      const boundsLeft = Math.max(8, column ? column.left + 8 : 8)
      const boundsRight = Math.min(window.innerWidth - 8, column ? column.right - 8 : window.innerWidth - 8)
      const fittedWidth = Math.max(160, Math.min(menuWidth, boundsRight - boundsLeft))
      const preferredLeft = attachmentsOpen ? rect.left : rect.right - fittedWidth
      const left = Math.max(boundsLeft, Math.min(preferredLeft, boundsRight - fittedWidth))
      const preferredTop = opensAbove ? rect.top - maxHeight - 8 : rect.bottom + 8
      const top = Math.max(8, Math.min(preferredTop, Math.max(8, window.innerHeight - maxHeight - 8)))
      setFloatingMenuPosition({ top, left, width: fittedWidth, maxHeight })
    }
    updatePosition()
    window.addEventListener('resize', updatePosition)
    window.addEventListener('scroll', updatePosition, true)
    // Re-place the menu whenever the layout around it changes (sidebar opened/closed, preview opened/closed).
    const column = anchor.closest('.workbench-composer')
    const observer = typeof ResizeObserver !== 'undefined' && column ? new ResizeObserver(updatePosition) : null
    if (observer && column) observer.observe(column)
    return () => {
      window.removeEventListener('resize', updatePosition)
      window.removeEventListener('scroll', updatePosition, true)
      observer?.disconnect()
    }
  }, [attachmentsOpen, modeOpen, variant])

  useEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, compact ? 120 : 160)}px`
  }, [input, compact])

  const stopVoiceMeter = () => {
    if (waveformFrameRef.current !== null) cancelAnimationFrame(waveformFrameRef.current)
    waveformFrameRef.current = null
    voiceStreamRef.current?.getTracks().forEach((track) => track.stop())
    voiceStreamRef.current = null
    analyserRef.current = null
    const context = audioContextRef.current
    audioContextRef.current = null
    if (context && context.state !== 'closed') void context.close()
    setWaveformLevels(Array.from({ length: 48 }, () => 0.08))
  }

  const startVoiceMeter = async () => {
    if (!navigator.mediaDevices?.getUserMedia) return
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      voiceStreamRef.current = stream
      const context = new AudioContext()
      audioContextRef.current = context
      const analyser = context.createAnalyser()
      analyser.fftSize = 256
      analyser.smoothingTimeConstant = 0.78
      context.createMediaStreamSource(stream).connect(analyser)
      analyserRef.current = analyser
      const samples = new Uint8Array(analyser.frequencyBinCount)
      let lastUpdate = 0
      const draw = (time: number) => {
        const current = analyserRef.current
        if (!current) return
        current.getByteFrequencyData(samples)
        if (time - lastUpdate > 45) {
          lastUpdate = time
          const levels = Array.from({ length: 48 }, (_, index) => {
            const bin = Math.min(samples.length - 1, Math.floor((index / 48) * samples.length * 0.72))
            return Math.max(0.07, Math.min(1, samples[bin] / 190))
          })
          setWaveformLevels(levels)
        }
        waveformFrameRef.current = requestAnimationFrame(draw)
      }
      waveformFrameRef.current = requestAnimationFrame(draw)
    } catch {
      toast.error('Allow microphone access to show the live voice waveform.')
    }
  }

  const startVoiceRecognition = () => {
    const SpeechRecognition = voiceRecognitionConstructor()
    if (!SpeechRecognition) { toast.error('Voice input is not available in this browser.'); return }
    const recognition = new SpeechRecognition()
    recognition.lang = navigator.language || 'en-US'; recognition.interimResults = true; recognition.continuous = true
    recognition.onresult = (event) => {
      const finalParts: string[] = []; const interimParts: string[] = []
      for (let index = event.resultIndex ?? 0; index < event.results.length; index += 1) {
        const result = event.results[index]; const text = result[0]?.transcript.trim()
        if (!text) continue
        if (result.isFinal) finalParts.push(text); else interimParts.push(text)
      }
      if (finalParts.length) { voiceFinalRef.current = [voiceFinalRef.current, ...finalParts].filter(Boolean).join(' '); setVoiceFinal(voiceFinalRef.current) }
      setVoiceInterim(interimParts.join(' '))
    }
    recognition.onerror = (event) => { setRecording(false); stopVoiceMeter(); const reason = voiceErrorMessage(event.error); if (reason) toast.error(reason) }
    recognition.onend = () => { recognitionRef.current = null; if (!voicePausedRef.current) { setRecording(false); stopVoiceMeter() } }
    recognitionRef.current = recognition
    try { recognition.start(); setRecording(true); voicePausedRef.current = false; setVoicePaused(false); void startVoiceMeter() } catch { setRecording(false); toast.error('Could not start voice input.') }
  }

  const finishVoice = async (commit: boolean) => {
    voicePausedRef.current = false
    const active = recognitionRef.current
    recognitionRef.current = null; stopVoiceMeter(); setRecording(false); setVoicePaused(false)
    await settleVoice(active, commit)
    if (commit) {
      const transcript = [voiceBaseRef.current, voiceFinalRef.current, voiceInterim].filter(Boolean).join(' ').trim()
      setInput(transcript)
    }
    setVoiceFinal(''); setVoiceInterim(''); voiceFinalRef.current = ''
  }

  const toggleVoice = () => {
    if (recording) { void finishVoice(true); return }
    voiceBaseRef.current = input.trim(); voiceFinalRef.current = ''; setVoiceFinal(''); setVoiceInterim(''); startVoiceRecognition()
  }

  useEffect(() => () => {
    if (waveformFrameRef.current !== null) cancelAnimationFrame(waveformFrameRef.current)
    voiceStreamRef.current?.getTracks().forEach((track) => track.stop())
    const context = audioContextRef.current
    if (context && context.state !== 'closed') void context.close()
  }, [])

  return (
    <div className={compact ? 'border-t border-border bg-card/40 backdrop-blur p-3' : ''}>
      {variant === 'chat' && recording && <div className="mb-2 flex min-h-[76px] items-center gap-3 rounded-2xl border border-white/10 bg-[#202321] px-3 py-2.5 text-white">
        <button type="button" onClick={() => finishVoice(false)} aria-label="Discard voice transcription" className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-white/60 hover:bg-white/10"><X className="h-4 w-4" /></button>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2"><Mic className={cn('h-4 w-4', voicePaused ? 'text-white/45' : 'text-emerald-300')} /><span className="text-xs text-white/60">{voicePaused ? 'Paused' : 'Listening'}</span><div role="img" aria-label="Live microphone waveform" className="ml-auto flex h-6 min-w-0 flex-1 items-center justify-end gap-[2px] overflow-hidden pl-3">{waveformLevels.map((level, index) => <span key={index} className="w-[3px] shrink-0 rounded-full bg-emerald-300/90 transition-[height] duration-75" style={{ height: `${Math.max(2, Math.round(level * (voicePaused ? 12 : 22)))}px` }} />)}</div></div>
          <p className="mt-1 min-h-5 break-words text-sm text-white/85" aria-live="polite">{voicePaused ? ([voiceFinal, voiceInterim].filter(Boolean).join(' ') || 'Resume when ready.') : 'Transcribing...'}</p>
        </div>
        <button type="button" onClick={() => { if (voicePaused) { voicePausedRef.current = false; startVoiceRecognition() } else { voicePausedRef.current = true; setVoicePaused(true); recognitionRef.current?.stop(); stopVoiceMeter() } }} aria-label={voicePaused ? 'Resume voice transcription' : 'Pause voice transcription'} className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-white/65 hover:bg-white/10">{voicePaused ? <ArrowRight className="h-4 w-4" /> : <span className="h-3.5 w-3.5 rounded-sm bg-current" />}</button>
        <button type="button" onClick={() => finishVoice(true)} aria-label="Use voice transcription" className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white text-[#141615]"><Check className="h-5 w-5" /></button>
      </div>}
      {pendingAttachment && <div className="mb-3 flex px-1"><PendingImageChip attachment={pendingAttachment} onRemove={onClearAttachment} tone="dark" /></div>}
      {selectionChips.length > 0 && <div className="mb-2 flex flex-wrap gap-1.5 px-1" data-testid="selected-element-chip">{selectionChips.map((chip) => <span key={chip.key} className="inline-flex items-center gap-1 rounded-md border border-[#22c55e]/40 bg-[#16a34a]/15 py-0.5 pl-1.5 pr-0.5 text-[12px] font-medium text-[#4ade80]"><MousePointer2 className="h-3 w-3" />{chip.label}<button type="button" aria-label="Remove selection" onClick={onClearSelection} className="grid h-4 w-4 place-items-center rounded hover:bg-white/10"><X className="h-3 w-3" /></button></span>)}</div>}
      {figmaImport && <div className="mb-3 flex px-1"><FigmaImportCard item={figmaImport} tone="dark" onRemove={onRemoveFigma} /></div>}
      {coreFiles.length > 0 && <div className="mb-3 flex flex-wrap gap-2 px-1">{coreFiles.map((file, index) => <CoreAttachmentChip key={`${file.name}-${index}`} file={file} tone="dark" onRemove={() => onRemoveCoreFile?.(file.name)} onMoveEarlier={index > 0 && onMoveCoreFile ? () => onMoveCoreFile(index) : undefined} />)}</div>}
      <div className={cn(
        'px-3 py-2',
        variant === 'chat'
          ? 'grid min-h-[96px] grid-cols-[auto_minmax(0,1fr)_auto_auto_auto] grid-rows-[minmax(34px,1fr)_auto] items-end gap-x-1.5 gap-y-0 rounded-[24px] bg-[oklch(0.272_0.002_107)] px-3 py-3 shadow-[0_0_0_1px_rgba(255,255,255,0.1)]'
          : 'flex items-end gap-2 rounded-[28px] border border-border bg-card/60 shadow-sm transition-all focus-within:border-primary/40 focus-within:ring-2 focus-within:ring-primary/10',
      )}>
        {variant === 'chat' ? (
          <div className="relative row-start-2 col-start-1 mb-0.5">
            <button ref={attachmentsButtonRef} type="button" onClick={() => { setModeOpen(false); setAttachmentsOpen((value) => !value) }} className="grid h-10 w-10 place-items-center rounded-full border border-white/10 text-white/65 transition-all duration-200 hover:-translate-y-0.5 hover:border-emerald-300/40 hover:bg-emerald-300/10 hover:text-emerald-200 hover:shadow-lg hover:shadow-emerald-950/20 active:translate-y-0 active:scale-95 sm:h-9 sm:w-9" aria-label={attachmentsOpen ? 'Close attachments menu' : 'Add images, files, or Figma context'} title="Add images, files, or Figma context" aria-expanded={attachmentsOpen}>{attachmentsOpen ? <X className="h-[17px] w-[17px]" /> : <Plus className="h-[17px] w-[17px]" />}</button>
            {attachmentsOpen && typeof document !== 'undefined' && createPortal(<div style={{ position: 'fixed', top: floatingMenuPosition?.top ?? 8, left: floatingMenuPosition?.left ?? 8, width: floatingMenuPosition?.width, maxHeight: floatingMenuPosition?.maxHeight, visibility: floatingMenuPosition ? 'visible' : 'hidden' }} className="z-[1000] w-60 max-w-[calc(100vw-1rem)] overflow-y-auto rounded-xl border border-white/10 bg-[#222624] p-1 shadow-xl shadow-black/30">
              <p className="px-3 pb-1 pt-2 text-[11px] font-medium uppercase tracking-wide text-white/40">Add to your prompt</p>
              <button type="button" onClick={() => { builderFilesInputRef.current?.removeAttribute('accept'); builderFilesInputRef.current?.click() }} className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm text-white/80 hover:bg-white/5"><Paperclip className="h-4 w-4" /> Attach files</button>
              <button type="button" onClick={() => { builderFilesInputRef.current?.setAttribute('accept','image/*'); builderFilesInputRef.current?.click() }} className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm text-white/80 hover:bg-white/5"><ImageIcon className="h-4 w-4" /> Attach image</button>
              <button type="button" onClick={() => { setAttachmentsOpen(false); onOpenCoreComposer?.('figma') }} className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm text-white/80 hover:bg-white/5"><Figma className="h-4 w-4 text-fuchsia-300" /> Import from Figma</button>
              <input ref={builderFilesInputRef} type="file" multiple className="hidden" onChange={(e) => { const files = Array.from(e.target.files ?? []); if (!files.length) return; (window as Window & { __seltraBuilderFiles?: File[] }).__seltraBuilderFiles = files; onOpenCoreComposer?.('files'); e.currentTarget.value = '' }} />
            </div>, document.body)}
          </div>
        ) : <label className="flex h-9 w-9 flex-shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted/60 hover:text-primary"><Plus className="h-[18px] w-[18px]" /><input type="file" className="hidden" accept="image/*" onChange={(e) => { const f = e.target.files?.[0]; if (f) onAttach(f); e.target.value = '' }} /></label>}
        <textarea
          ref={textareaRef}
          value={input}
          onPaste={(e) => { const files = filesFromTransfer(e.clipboardData); if (stagePromptFiles(files, onOpenCoreComposer)) e.preventDefault() }}
                    onDragOver={(e) => { if (Array.from(e.dataTransfer.types).includes('Files')) e.preventDefault() }}
                    onDrop={(e) => { const files = filesFromTransfer(e.dataTransfer); if (stagePromptFiles(files, onOpenCoreComposer)) e.preventDefault() }}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send() } }}
          rows={1}
          wrap="soft"
          readOnly={variant !== 'chat' && sending}
          aria-busy={variant !== 'chat' && sending ? true : undefined}
          placeholder={placeholder ?? (pendingAttachment ? 'Describe what to do with this image...' : 'Message your agent...')}
          enterKeyHint="send"
          className={cn('min-w-0 resize-none bg-transparent py-1.5 px-1 text-sm outline-none leading-[1.5] overflow-x-hidden whitespace-pre-wrap break-words composer-textarea', variant !== 'chat' && sending && 'text-muted-foreground opacity-60', variant === 'chat' ? 'row-start-1 col-span-5 w-full self-start text-[15px] leading-6 text-white placeholder:text-white/35' : 'flex-1 placeholder:text-muted-foreground')}
          style={{ minHeight: variant === 'chat' ? 34 : 36, maxHeight: compact || variant === 'chat' ? 120 : 160, overflowY: 'auto', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}
        />
        {variant === 'chat' && <div className="relative row-start-2 col-start-3 mb-0.5"><button ref={modeButtonRef} type="button" onClick={() => { setAttachmentsOpen(false); setModeOpen((value) => !value) }} className={cn('inline-flex items-center gap-1 rounded-lg px-2 py-2 text-[13px] transition-colors sm:text-sm', modeOpen ? 'bg-white/10 text-white' : 'text-white/55 hover:bg-white/5 hover:text-white')}>{builderMode === 'plan' ? 'Plan' : builderMode === 'chat' ? 'Chat' : 'Build'} <ChevronDown className={cn('h-4 w-4 transition-transform duration-200', modeOpen && 'rotate-180')} /></button>{modeOpen && typeof document !== 'undefined' && createPortal(<div style={{ position: 'fixed', top: floatingMenuPosition?.top ?? 8, left: floatingMenuPosition?.left ?? 8, width: floatingMenuPosition?.width, maxHeight: floatingMenuPosition?.maxHeight, visibility: floatingMenuPosition ? 'visible' : 'hidden' }} className="z-[1000] w-64 max-w-[calc(100vw-1rem)] overflow-y-auto rounded-xl border border-white/10 bg-[#222624] p-1 shadow-xl shadow-black/30">{([{mode:'build',title:'Build',description:'Make changes directly',icon:Wrench},{mode:'chat',title:'Chat',description:'Ask anything, explore ideas',icon:MessageSquare},{mode:'plan',title:'Plan',description:'Detailed spec for complex builds',icon:ListTodo}] as const).map(({mode,title,description,icon:ModeIcon})=><button key={mode} type="button" onClick={() => { onBuilderModeChange?.(mode); setModeOpen(false) }} className={cn('flex w-full items-start gap-2.5 rounded-lg px-3 py-2.5 text-left text-white/80 transition-colors', builderMode===mode ? 'bg-white/10' : 'hover:bg-white/5')}><ModeIcon className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300"/><span className="min-w-0 flex-1"><span className="flex items-center gap-2 text-sm font-medium">{title}{mode==='chat'&&<span className="rounded-full bg-blue-500/20 px-2 py-0.5 text-[10px] font-semibold text-blue-200">Free</span>}</span><span className="mt-0.5 block text-xs text-white/50">{description}</span></span>{builderMode===mode&&<Check className="mt-0.5 h-4 w-4 text-emerald-300"/>}</button>)}</div>, document.body)}</div>}
        {variant === 'chat' && (
          <button type="button" onClick={toggleVoice} className={`row-start-2 col-start-4 mb-0.5 grid h-10 w-10 place-items-center rounded-full sm:h-9 sm:w-9 ${recording ? 'text-red-300' : 'text-white/50 hover:bg-white/5 hover:text-white'}`} aria-label={recording ? 'Stop voice transcription' : 'Voice prompt'} title="Voice to text"><Mic className={`h-4 w-4 ${recording ? 'animate-pulse' : ''}`} /></button>
        )}
        <button
          type="button"
          onClick={() => { if (busy) { onStop?.(); return } send() }}
          disabled={!busy && (sending || pendingAttachment?.uploading || (!input.trim() && !pendingAttachment && coreFiles.length === 0 && !figmaImport))}
          aria-label={busy ? 'Stop' : 'Send'}
          className={cn('mb-0.5 flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full bg-[#22c55e] text-white transition-opacity hover:opacity-90 disabled:opacity-35 sm:h-9 sm:w-9', variant === 'chat' && 'row-start-2 col-start-5')}
        >
          {busy && variant !== 'chat' && sending ? <Loader2 className="h-4 w-4 animate-spin" /> : busy ? <span className="block h-3 w-3 rounded-[3px] bg-white" /> : variant === 'chat' ? <img src="/seltra/icons/send.png" alt="" className="h-[18px] w-[18px] object-contain" /> : <Send className="h-4 w-4" />}
        </button>
      </div>
    </div>
  )
}

// ── Tab content router ─────────────────────────────────────────────────────────
const TabActiveContext = createContext(true)
/** Live-activity tick for a dashboard tab: only the tab on screen reacts; a tab you left refreshes once when you come back. */
function useTabTick(tenantId: string | undefined) {
  const active = useContext(TabActiveContext)
  const tick = useMerchantActivityTick(tenantId)
  const seen = useRef(tick)
  if (active) seen.current = tick
  return seen.current
}

// Commerce tabs stay mounted once opened and are only hidden when you leave them, so coming back shows exactly what
// you left (data, scroll, filters) with no reload or re-render. They re-render only when the store changes or live
// activity arrives, never because some unrelated part of the dashboard updated.
const KEEP_ALIVE_TABS = ['mission', 'orders', 'sales', 'payments', 'products', 'invoices', 'analytics'] as const
type KeepAliveTab = (typeof KEEP_ALIVE_TABS)[number]
const KEEP_ALIVE_VIEWS: Record<KeepAliveTab, (props: { activeStore: StoreData | null; onNavigate?: (tab: string) => void }) => React.ReactElement> = {
  mission: ({ activeStore, onNavigate }) => <MissionControlTab activeStore={activeStore} onNavigate={onNavigate} />,
  orders: ({ activeStore, onNavigate }) => <OrdersTab activeStore={activeStore} onCreateStore={() => onNavigate?.('home')} />,
  sales: ({ activeStore }) => <SalesTab activeStore={activeStore} />,
  payments: ({ activeStore, onNavigate }) => <PaymentsTab activeStore={activeStore} onNavigate={onNavigate} />,
  products: ({ activeStore }) => <ProductsTab activeStore={activeStore} />,
  invoices: ({ activeStore, onNavigate }) => <InvoicesTab activeStore={activeStore} onCreateStore={() => onNavigate?.('home')} />,
  analytics: ({ activeStore }) => <AnalyticsTab activeStore={activeStore} />,
}
const KeptTab = memo(function KeptTab({ name, activeStore, onNavigate }: { name: KeepAliveTab; activeStore: StoreData | null; onNavigate?: (tab: string) => void }) {
  return KEEP_ALIVE_VIEWS[name]({ activeStore, onNavigate })
}, (a, b) => a.activeStore === b.activeStore && a.name === b.name)

function TabContent(props: Parameters<typeof TabContentView>[0]) {
  const { tab, activeStore, onNavigate } = props
  const [opened, setOpened] = useState<KeepAliveTab[]>(() => (KEEP_ALIVE_TABS as readonly string[]).includes(tab) ? [tab as KeepAliveTab] : [])
  const isKept = (KEEP_ALIVE_TABS as readonly string[]).includes(tab)
  useEffect(() => {
    if (isKept) setOpened((current) => current.includes(tab as KeepAliveTab) ? current : [...current, tab as KeepAliveTab])
  }, [tab, isKept])
  const navigateRef = useRef(onNavigate)
  navigateRef.current = onNavigate
  const stableNavigate = useCallback((next: string) => navigateRef.current?.(next), [])
  const visited = isKept && !opened.includes(tab as KeepAliveTab) ? [...opened, tab as KeepAliveTab] : opened
  return (
    <>
      {visited.map((name) => (
        <div key={name} hidden={name !== tab} className={name === tab ? 'flex min-h-0 flex-1 flex-col' : undefined}>
          <TabActiveContext.Provider value={name === tab}>
            <KeptTab name={name} activeStore={activeStore} onNavigate={stableNavigate} />
          </TabActiveContext.Provider>
        </div>
      ))}
      {!isKept && <TabContentView {...props} />}
    </>
  )
}

function TabContentView({
  tab, activeStore, stores, onSelectStore, onStoreDeleted, deleteStoreAppsFromCore, onStoreUpdated, reloadStores, user, credits, merchantProfile, coreSettingsApi, onProfileUpdated, onPreferencesUpdated, onUpgradePro, sessions, sessionsLoading, onSessionsUpdated, onNavigate, onCloseSettings,
}: {
  tab: string; activeStore: StoreData | null; stores: StoreData[]
  onSelectStore: (s: StoreData) => void; onStoreDeleted: (id: string) => void
  deleteStoreAppsFromCore: (tenantId: string) => Promise<string>
  onStoreUpdated: (s: StoreData) => void; reloadStores: () => Promise<void>
  user: { id?: string; email: string; name: string; joinedAt?: string; preferences?: Record<string, unknown> } | null
  credits: { used: number; limit: number; balance?: number; held?: number; resetsAt: string; period?: 'day' | 'month'; monthlyCap?: number; monthlyRemaining?: number } | null
  merchantProfile?: { businessType?: string; businessName?: string; storeName?: string; whatYouSell?: string; basedIn?: string } | null
  coreSettingsApi: CoreSettingsApi
  onProfileUpdated: (name: string) => void
  onPreferencesUpdated: (preferences: Record<string, unknown>) => void
  onUpgradePro: () => void
  sessions: SessionInfo[]
  sessionsLoading: boolean
  onSessionsUpdated: (sessions: SessionInfo[]) => void
  onNavigate?: (tab: string) => void
  onCloseSettings?: () => void
}) {
  if (tab === 'notifications') return <NotificationsTab activeStore={activeStore} />
  if (tab === 'store') return <StoreTab stores={stores} activeStore={activeStore} onSelectStore={onSelectStore} onStoreDeleted={onStoreDeleted} reloadStores={reloadStores} />
  if (tab === 'customers' || tab === 'marketing') return <CustomersTab activeStore={activeStore} mode={tab} onCreateStore={() => onNavigate?.('home')} />
  if (['account', 'billing', 'domains', 'help', 'agent', 'advanced', 'site-analytics', 'settings', 'danger'].includes(tab)) {
    return (
      <ProfileCenterTab
        mode={tab as 'account' | 'billing' | 'domains' | 'help' | 'agent' | 'advanced' | 'site-analytics' | 'settings' | 'danger'}
        activeStore={activeStore}
        user={user}
        stores={stores}
        credits={credits}
        merchantProfile={merchantProfile}
        coreSettingsApi={coreSettingsApi}
        onStoreUpdated={onStoreUpdated}
        onProfileUpdated={onProfileUpdated}
        onPreferencesUpdated={onPreferencesUpdated}
        onUpgradePro={onUpgradePro}
        sessions={sessions}
        sessionsLoading={sessionsLoading}
        onSessionsUpdated={onSessionsUpdated}
        onClose={onCloseSettings}
      />
    )
  }
  return null
}

// ── Shared primitives ──────────────────────────────────────────────────────────
function PageHeader({ title, subtitle, action }: { tab?: string; title: string; subtitle: string; action?: React.ReactNode }) {
  const language = useDashboardLanguage()
  return (
    <div className="dash-page-header flex min-w-0 flex-1 flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-[1.7rem] font-semibold leading-tight tracking-[-0.03em] text-[#3ddc84] lg:text-[1.25rem]">{translateDashboardText(title, language)}</h1>
        <p className="mt-1 max-w-2xl text-[15px] leading-snug text-white/75 lg:mt-0.5 lg:text-[13px] lg:text-white/55">{translateDashboardText(subtitle, language)}</p>
      </div>
      {action}
    </div>
  )
}

/** A real percentage change: green up arrow, red down arrow, flat dash; "new" when there was nothing before to compare with. */
function ChangeBadge({ pct, fresh }: { pct: number | null | undefined; fresh?: boolean }) {
  // Always an icon: green up / red down for a real change, a flat dash when unchanged or there is nothing earlier to compare with.
  const value = pct ?? null
  if (value === null && fresh) return <span className="inline-flex items-center gap-0.5 text-[12px] font-medium text-[#3ddc84] lg:mb-0.5 lg:text-[11px]" title="Nothing earlier to compare with yet">new <ArrowUp aria-hidden className="h-3 w-3" /></span>
  const up = value !== null && value > 0
  const down = value !== null && value < 0
  return (
    <span className={cn('inline-flex items-center gap-0.5 text-[12px] font-medium lg:mb-0.5 lg:text-[11px]', up ? 'text-[#3ddc84]' : down ? 'text-red-400' : 'text-white/45')} title={value === null ? 'Nothing earlier to compare with yet' : undefined}>
      {value === null ? '0%' : `${up ? '+ ' : ''}${value}%`}
      {up ? <ArrowUp aria-hidden className="h-3 w-3" /> : down ? <ArrowDown aria-hidden className="h-3 w-3" /> : <Minus aria-hidden className="h-3 w-3" />}
    </span>
  )
}

function MetricCard({ label, value, delta, change, hint, fresh }: { label: string; value: string; delta?: string; change?: number | null; hint?: string; fresh?: boolean }) {
  const language = useDashboardLanguage()
  return (
    <div className="dash-metric-card rounded-2xl border border-[#3a3a38] bg-[#21211f] px-3.5 py-4 lg:rounded-xl lg:px-3 lg:py-2.5">
      <div className="text-[10px] font-medium uppercase tracking-[0.08em] text-white/45">{translateDashboardText(label, language)}</div>
      <div className="mt-3 flex flex-col items-start gap-1.5 lg:mt-1.5 lg:flex-row lg:items-end lg:gap-1.5">
        <div className={cn('max-w-full break-words font-semibold leading-tight tracking-tight text-white lg:text-[1.15rem] lg:leading-none', value.length > 7 ? 'text-[1.2rem]' : 'text-[1.65rem]')}>{value}</div>
        {change !== undefined && <ChangeBadge pct={change} fresh={fresh} />}
        {change === undefined && delta != null && (
          <span className="inline-flex items-center gap-0.5 text-[12px] font-medium text-[#3ddc84] lg:mb-0.5 lg:text-[11px]">
            + {delta} <ArrowUp aria-hidden className="h-3 w-3" />
          </span>
        )}
      </div>
      {hint && <div className="mt-1 text-[11px] text-white/40">{hint}</div>}
    </div>
  )
}

function StatusBadge({ status }: { status: string }) {
  const language = useDashboardLanguage()
  return <span className={`rounded-full border px-2.5 py-1 font-mono text-[10px] ${statusClass(status)}`}>{translateDashboardText(status, language)}</span>
}

function GridHeader({ cols, items }: { cols: string; items: string[] }) {
  const language = useDashboardLanguage()
  return (
    <div className={`grid ${cols} gap-3 border-b border-[#3a3a38] px-4 py-2 text-left text-[12px] font-medium capitalize text-white/70 md:px-5 [&>*]:min-w-0 [&>*]:truncate`}>
      {items.map((item, index) => <div key={`${item}-${index}`}>{translateDashboardText(item, language)}</div>)}
    </div>
  )
}

const DASH_ICONS = {
  store: '/assets/icons/store-mark.png',
  product: '/assets/icons/icons8-product%201.png',
  tag: '/assets/icons/icons8-price-tag%201.png',
  coins: '/assets/icons/icons8-billing%201.png',
  booklet: '/assets/icons/icons8-folded-booklet%201.png',
  database: '/assets/icons/icons8-database%201.png',
}

function CreateStoreButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="mt-4 inline-flex h-11 min-w-[220px] items-center justify-center rounded-xl bg-[#22c55e] px-6 text-sm font-semibold text-white hover:bg-[#16a34a]">
      Create a store
    </button>
  )
}

function EmptyArtwork({ icon, text, size = 'table', action }: { icon: string; text: string; size?: 'home' | 'table' | 'page'; action?: React.ReactNode }) {
  const language = useDashboardLanguage()
  const height = size === 'page' ? 'min-h-[280px] lg:min-h-[440px]' : size === 'home' ? 'min-h-[180px] lg:min-h-[220px]' : 'min-h-[240px] lg:min-h-[300px]'
  return (
    <div className={cn('grid place-items-center px-4 py-8 text-center', height)}>
      <div>
        <img src={icon} alt="" className="mx-auto h-11 w-11 object-contain" />
        <p className="mt-2.5 text-[15px] text-white/90 lg:text-[13px]">{translateDashboardText(text, language)}</p>
        {action}
      </div>
    </div>
  )
}

function DashPanel({ children, className }: { children: React.ReactNode; className?: string }) {
  return <section className={cn('dash-panel overflow-hidden rounded-2xl bg-[#21211f]', className)}>{children}</section>
}

function TableFrame({ children }: { children: React.ReactNode }) {
  return <div className="mx-3 mb-3 mt-3 overflow-hidden rounded-xl border border-[#3a3a38] bg-[#21211f]">{children}</div>
}

function dashActionClass(extra = '') {
  return cn('inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#1f8f4a] px-3 text-[13px] font-medium text-white hover:bg-[#187a3e]', extra)
}

function RevenueChart({ orders, range, series }: { orders?: OrderRecord[]; range?: '12m' | '6m' | '30d' | '7d'; series?: Array<{ label: string; value: number }> }) {
  const [hover, setHover] = useState<number | null>(null)
  const [box, setBox] = useState<HTMLDivElement | null>(null)
  const [boxWidth, setBoxWidth] = useState(0)
  useEffect(() => {
    if (!box) return
    const observer = new ResizeObserver(([entry]) => setBoxWidth(entry.contentRect.width))
    observer.observe(box)
    return () => observer.disconnect()
  }, [box])
  const points = useMemo(() => {
    if (series) return series
    if (!orders || !range) return []
    const now = new Date()
    const buckets: { label: string; value: number }[] = []
    const paidValue = (created: Date) => orders
      .filter((order) => hasConfirmedPayment(order) && new Date(order.createdAt).toDateString() === created.toDateString())
      .reduce((sum, order) => sum + Number(order.merchantAmount ?? order.totalAmount ?? 0), 0)
    if (range === '7d' || range === '30d') {
      const days = range === '7d' ? 7 : 30
      for (let i = days - 1; i >= 0; i -= 1) {
        const day = new Date(now)
        day.setDate(day.getDate() - i)
        buckets.push({
          label: day.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
          value: paidValue(day),
        })
      }
    } else {
      const months = range === '12m' ? 12 : 6
      for (let i = months - 1; i >= 0; i -= 1) {
        const month = new Date(now.getFullYear(), now.getMonth() - i, 1)
        const value = orders.filter((order) => {
          if (!hasConfirmedPayment(order)) return false
          const created = new Date(order.createdAt)
          return created.getFullYear() === month.getFullYear() && created.getMonth() === month.getMonth()
        }).reduce((sum, order) => sum + Number(order.merchantAmount ?? order.totalAmount ?? 0), 0)
        buckets.push({ label: month.toLocaleDateString(undefined, { month: 'short' }), value })
      }
    }
    return buckets
  }, [orders, range, series])

  if (points.every((point) => point.value === 0)) return null
  const height = 168
  // On narrow screens the viewBox matches the box (160px tall for 196 units) so text is not shrunk to fit 720 units.
  const width = boxWidth > 0 && boxWidth < 560 ? Math.round(boxWidth * (height + 28) / 160) : 720
  const labelStep = Math.max(1, Math.ceil(44 / (width / Math.max(1, points.length - 1))))
  const max = Math.max(...points.map((point) => point.value), 1)
  const coords = points.map((point, index) => ({
    ...point,
    x: points.length === 1 ? width / 2 : (index / (points.length - 1)) * width,
    y: height - (point.value / max) * (height - 24) - 12,
  }))
  const line = (offset: number) => coords.map((point, index) => `${index === 0 ? 'M' : 'L'} ${point.x} ${Math.min(height - 4, point.y + offset)}`).join(' ')
  const active = hover == null ? null : coords[hover]

  return (
    <div className="relative px-3 pb-1 pt-3">
      <div ref={setBox} aria-hidden />
      {active && (
        <div className="pointer-events-none absolute z-10 -translate-x-1/2 rounded-xl bg-white px-3 py-2 text-center text-neutral-950 shadow-lg" style={{ left: `calc(${(active.x / width) * 100}% )`, top: 8 }}>
          <div className="text-xs">{active.label}</div>
          <div className="text-sm font-semibold">{money(active.value)}</div>
        </div>
      )}
      <svg viewBox={`0 0 ${width} ${height + 28}`} className="h-40 w-full" onMouseLeave={() => setHover(null)}>
        <path d={line(22)} fill="none" stroke="#1b8a45" strokeWidth="2" opacity="0.7" />
        <path d={line(0)} fill="none" stroke="#3ddc84" strokeWidth="2.5" />
        {coords.map((point, index) => (
          <g key={`${point.label}-${index}`} onMouseEnter={() => setHover(index)}>
            <rect x={point.x - 18} y={0} width={36} height={height} fill="transparent" />
            {hover === index && (
              <>
                <line x1={point.x} y1={8} x2={point.x} y2={height} stroke="rgba(255,255,255,0.28)" />
                <circle cx={point.x} cy={point.y} r="5" fill="#3ddc84" stroke="#0f1a14" strokeWidth="2" />
              </>
            )}
            {(coords.length - 1 - index) % labelStep === 0 && (
              <text x={point.x} y={height + 20} textAnchor={index === 0 ? 'start' : index === coords.length - 1 ? 'end' : 'middle'} fill="rgba(255,255,255,0.45)" fontSize="11">{point.label}</text>
            )}
          </g>
        ))}
      </svg>
    </div>
  )
}

function EmptyRows({ text }: { text: string }) {
  const language = useDashboardLanguage()
  return <div className="p-10 text-center text-sm text-muted-foreground">{translateDashboardText(text, language)}</div>
}

function PaginationControls({ page, total, pageSize, onPage }: { page: number; total: number; pageSize: number; onPage: (page: number) => void }) {
  const language = useDashboardLanguage()
  const pages = Math.max(1, Math.ceil(total / pageSize))
  if (total <= pageSize) return null
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-4 py-3 text-xs text-muted-foreground">
      <span>{translateDashboardText('Page', language)} {page} {translateDashboardText('of', language)} {pages}</span>
      <div className="flex gap-2">
        <Button size="sm" variant="outline" className="h-8 rounded-full" disabled={page <= 1} onClick={() => onPage(page - 1)}>
          <ChevronLeft className="h-3.5 w-3.5" /> {translateDashboardText('Prev', language)}
        </Button>
        <Button size="sm" variant="outline" className="h-8 rounded-full" disabled={page >= pages} onClick={() => onPage(page + 1)}>
          {translateDashboardText('Next', language)} <ChevronRight className="h-3.5 w-3.5" />
        </Button>
      </div>
    </div>
  )
}
function OrderList({ rows, amountField }: { rows: OrderRecord[]; amountField?: 'merchant' | 'total' }) {
  return (
    <>
      <div className="hidden md:block">
        <GridHeader cols="grid-cols-[.8fr_1.4fr_.7fr_.8fr_.8fr]" items={['order ref', 'customer', 'items', 'amount', 'date']} />
      </div>
      <div className="divide-y divide-border">
        {rows.map((order) => {
          const ref = (order.paymentRef ?? order.paystackRef) ?? order.id
          const amount = money(amountField === 'merchant' ? order.merchantAmount ?? order.totalAmount : order.totalAmount, order.currency)
          return (
            <div key={order.id} className="px-4 py-3 text-[13px] md:grid md:grid-cols-[.8fr_1.4fr_.7fr_.8fr_.8fr] md:items-center md:gap-3 md:px-5 md:py-2.5 md:[&>*]:min-w-0">
              <div className="flex items-start justify-between gap-3 md:hidden">
                <div className="min-w-0">
                  <div className="truncate font-medium">{order.customerName || order.customerEmail}</div>
                  <div className="mt-1 text-xs text-muted-foreground">{order.items?.length ?? 0} items · {new Date(order.createdAt).toLocaleDateString()}</div>
                </div>
                <div className="shrink-0 text-right">
                  <div className="font-semibold">{amount}</div>
                  <div className="mt-1 font-mono text-[11px] text-muted-foreground" title={ref}>{shortOrderRef(ref)}</div>
                </div>
              </div>
              <div className="hidden min-w-0 truncate font-mono text-xs md:block" title={ref}>{shortOrderRef(ref)}</div>
              <div className="hidden min-w-0 truncate md:block">{order.customerName || order.customerEmail}</div>
              <div className="hidden md:block">{order.items?.length ?? 0} items</div>
              <div className="hidden md:block">{amount}</div>
              <div className="hidden text-muted-foreground md:block">{new Date(order.createdAt).toLocaleDateString()}</div>
            </div>
          )
        })}
      </div>
    </>
  )
}

// ── Tab components ─────────────────────────────────────────────────────────────
function MissionControlTab({ activeStore, onNavigate }: { activeStore: StoreData | null; onNavigate?: (tab: string) => void }) {
  const [range, setRange] = useState<InsightsRange>('12m')
  const tenantId = storeIdOf(activeStore)
  const liveTick = useTabTick(tenantId)
  const { data: overview } = useTabData<InsightsOverview>(insightsPath(tenantId, range), liveTick)
  const { data: latest } = useTabData<Paginated<OrderRecord>>(tenantId ? tabPaths.orders(tenantId, 1, 5) : null, liveTick)
  const orders = latest?.data ?? []
  const series = useMemo(() => seriesPoints(overview), [overview])
  const [shareUrl, setShareUrl] = useState<string | null>(null)
  const openSuggestion = (action: NonNullable<InsightSuggestion['action']>) => {
    if (action.tab === 'share' && action.url) { setShareUrl(action.url); return }
    if (action.tab === 'delivery') {
      try { sessionStorage.setItem(SETTINGS_SECTION_KEY, 'workflow') } catch { /* ignore */ }
      onNavigate?.('settings')
      return
    }
    onNavigate?.(action.tab)
  }

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="mx-auto max-w-6xl px-4 py-5 sm:px-5">
        <PageHeader title="Dashboard" subtitle="Revenue, fulfillment, invoices, customer signals, and agent recommendations." />
        <div className="mt-4 grid grid-cols-2 gap-2.5 lg:grid-cols-4">
          <MetricCard label="today revenue" value={money(overview?.revenue.today ?? 0)} change={overview ? overview.revenue.todayChangePct : null} fresh={(overview?.revenue.today ?? 0) > 0} />
          <MetricCard label="pending orders" value={String(overview?.orders.toFulfil ?? 0)} change={overview ? overview.orders.todayChangePct : null} />
          <MetricCard label="customers" value={String(overview?.customers.total ?? 0)} change={overview ? overview.customers.changePct : null} fresh={(overview?.customers.total ?? 0) > 0} />
          <MetricCard label="invoices due" value={String(overview?.orders.invoicesDue ?? 0)} change={null} />
        </div>
        <div className="mt-3 flex flex-col gap-3 lg:grid lg:grid-cols-[1.35fr_.75fr]">
        <DashPanel className="order-2 lg:order-1 lg:col-span-2">
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-3.5">
            <h2 className="text-[15px] font-semibold text-white">Analytics</h2>
            <div className="flex flex-wrap items-center gap-1.5">
              {([
                ['12m', '12 Months'],
                ['6m', '6 Months'],
                ['30d', '30 Days'],
                ['7d', '7 Days'],
              ] as const).map(([id, label]) => (
                <button key={id} type="button" onClick={() => setRange(id)} className={cn('rounded-md px-2.5 py-1 text-[13px]', range === id ? 'bg-[#1f8f4a] text-white' : 'text-white/55 hover:text-white')}>{label}</button>
              ))}
              <button type="button" onClick={() => window.print()} className={dashActionClass('ml-1')}>
                <Download className="h-3.5 w-3.5" /> Export PDF
              </button>
            </div>
          </div>
          <RevenueChart series={series} />
          {overview && overview.revenue.allTime === 0 && <EmptyArtwork size="home" icon={DASH_ICONS.database} text="No data available" />}
        </DashPanel>
          <DashPanel className="order-3 lg:order-2">
            <div className="flex items-start justify-between gap-3 px-4 py-3">
              <div>
                <h2 className="text-[13px] font-semibold text-white">Latest orders</h2>
                <p className="mt-0.5 text-[12px] text-white/45">Recent customers who made orders</p>
              </div>
              <button type="button" onClick={() => onNavigate?.('orders')} className="inline-flex items-center gap-0.5 text-[13px] text-[#3ddc84]">
                See All Transactions <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
            {orders.length === 0 ? <EmptyArtwork size="home" icon={DASH_ICONS.store} text={activeStore ? 'Orders will appear here after checkout.' : 'Select or create a store first.'} /> : <OrderList rows={orders} />}
          </DashPanel>
          <DashPanel className="order-1 p-3.5 lg:order-3">
            <h2 className="text-[13px] font-semibold text-white">Agent suggestions</h2>
            <div className="mt-2.5 space-y-2">
              {(overview?.suggestions.length ? overview.suggestions.slice(0, 3) : [{ id: 'none', title: overview ? 'Nothing needs your attention right now.' : 'Reading your store…', detail: '', tone: 'info' as const }]).map((item) => (
                <div key={item.id} title={item.detail} role={'action' in item && item.action ? 'button' : undefined} onClick={() => { const action = 'action' in item ? item.action : undefined; if (action) openSuggestion(action) }} className={cn('flex items-start gap-2 rounded-lg border border-[#3a3a38] bg-[#21211f] px-2.5 py-2 text-[13px] text-white/85', 'action' in item && item.action && 'cursor-pointer hover:border-[#3ddc84]/40')}>
                  <Sparkles className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-[#3ddc84]" /><span className="leading-snug">{item.title}</span>
                </div>
              ))}
            </div>
          </DashPanel>
        </div>
      </div>
      {shareUrl && <ShareStoreDialog url={shareUrl} storeName={activeStore?.name ?? 'our store'} onClose={() => setShareUrl(null)} />}
    </div>
  )
}

function InvoicesTab({ activeStore, onCreateStore }: { activeStore: StoreData | null; onCreateStore?: () => void }) {
  const [saving, setSaving] = useState(false)
  const [modalOpen, setModalOpen] = useState(false)
  const [page, setPage] = useState(1)
  const [form, setForm] = useState({
    customerName: '',
    customerEmail: '',
    dueDate: '',
    tax: '',
    discount: '',
    items: [{ description: '', quantity: '1', unitPrice: '' }],
  })
  const tenantId = storeIdOf(activeStore)
  const pageSize = 6
  const { data: list, loading, reload: load } = useTabData<Paginated<InvoiceRecord>>(tenantId ? tabPaths.invoices(tenantId, page) : null)
  const rows = list?.data ?? []
  const total = list?.total ?? 0
  const visibleRows = rows
  useEffect(() => { setPage(1) }, [tenantId])

  const create = async () => {
    if (!tenantId || saving) return
    const items = form.items
      .map((item) => ({ description: item.description || 'Invoice item', quantity: Number(item.quantity || 1), unitPrice: Number(item.unitPrice || 0) }))
      .filter((item) => item.unitPrice > 0 && item.quantity > 0)
    if (!form.customerName.trim() || !form.customerEmail.trim() || items.length === 0) {
      toast.error('Customer name, email, and at least one priced item are required')
      return
    }
    if (invoicePreview(form).invalid) {
      toast.error('Tax and discount must be between 0 and 100%')
      return
    }
    setSaving(true)
    const { error } = await apiFetch<InvoiceRecord>('/api/v5/invoices', {
      method: 'POST',
      body: JSON.stringify({
        tenantId,
        customerName: form.customerName,
        customerEmail: form.customerEmail,
        dueDate: form.dueDate || undefined,
        tax: Number(form.tax || 0),
        discount: Number(form.discount || 0),
        items,
      }),
    })
    setSaving(false)
    if (error) { toast.error(error); return }
    setForm({ customerName: '', customerEmail: '', dueDate: '', tax: '', discount: '', items: [{ description: '', quantity: '1', unitPrice: '' }] })
    setModalOpen(false)
    toast.success('Invoice created')
    setPage(1)
    void load()
  }

  const updateItem = (index: number, key: 'description' | 'quantity' | 'unitPrice', value: string) => {
    setForm((current) => ({
      ...current,
      items: current.items.map((item, idx) => idx === index ? { ...item, [key]: value } : item),
    }))
  }

  const addItem = () => setForm((current) => ({ ...current, items: [...current.items, { description: '', quantity: '1', unitPrice: '' }] }))
  const removeItem = (index: number) => setForm((current) => ({ ...current, items: current.items.filter((_, idx) => idx !== index) }))

  // One action per invoice at a time: a second click while a send is in flight does nothing. The server is the
  // final word: it claims the send before emailing and answers `alreadySent` to any later request.
  const [invoiceBusy, setInvoiceBusy] = useState<Record<string, 'send' | 'paid'>>({})
  const invoiceBusyRef = useRef<Set<string>>(new Set())
  const [sentNotice, setSentNotice] = useState<InvoiceSentNoticeData | null>(null)
  const closeSentNotice = useCallback(() => setSentNotice(null), [])

  const runInvoiceAction = async (invoice: InvoiceRecord, action: 'send' | 'paid') => {
    if (invoiceBusyRef.current.has(invoice.id)) return
    if (action === 'send' && invoice.sentAt) {
      setSentNotice({ number: invoice.number, customerEmail: invoice.customerEmail, sentAt: invoice.sentAt })
      return
    }
    invoiceBusyRef.current.add(invoice.id)
    setInvoiceBusy((current) => ({ ...current, [invoice.id]: action }))
    try {
      const path = action === 'send' ? `/api/v5/invoices/${encodeURIComponent(invoice.id)}/send` : `/api/v5/invoices/${encodeURIComponent(invoice.id)}/paid`
      const { data, error } = await apiFetch<InvoiceRecord & { alreadySent?: boolean }>(path, { method: action === 'send' ? 'POST' : 'PATCH', body: JSON.stringify({ tenantId }) })
      if (error) { toast.error(error); return }
      if (action === 'send' && data?.alreadySent) {
        setSentNotice({ number: data.number ?? invoice.number, customerEmail: data.customerEmail ?? invoice.customerEmail, sentAt: data.sentAt ?? null })
      } else {
        toast.success(action === 'send' ? `Invoice sent to ${invoice.customerEmail}` : 'Invoice marked paid')
      }
      void load()
    } finally {
      invoiceBusyRef.current.delete(invoice.id)
      setInvoiceBusy((current) => { const next = { ...current }; delete next[invoice.id]; return next })
    }
  }

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="mx-auto max-w-6xl px-4 py-5 sm:px-5">
        <div className="mb-5 flex flex-wrap items-start justify-between gap-4">
          <PageHeader title="Invoices" subtitle="Create, send, download, and mark invoices as paid." />
          <Button onClick={() => setModalOpen(true)} disabled={!tenantId} className={dashActionClass()}><Plus className="h-4 w-4" /> Create invoice</Button>
        </div>
        <DashPanel>
          <div className="flex items-center justify-between px-4 pt-3.5">
            <h2 className="text-[15px] font-semibold text-[#3ddc84]">Invoice list</h2>
            <span className="text-sm text-white/55">Sort: Customer <ChevronDown className="ml-1 inline h-4 w-4" /></span>
          </div>
          <TableFrame>
          <div className="hidden md:block">
            <GridHeader cols="grid-cols-[.8fr_1.3fr_.8fr_.7fr_.8fr_1fr]" items={['number', 'customer', 'total', 'status', 'due', 'actions']} />
          </div>
          {loading ? <EmptyRows text="Loading invoices…" /> : rows.length === 0 ? <EmptyArtwork icon={DASH_ICONS.store} text={activeStore ? 'No invoices yet.' : 'Select or create a store first.'} action={!activeStore && onCreateStore ? <CreateStoreButton onClick={onCreateStore} /> : undefined} /> : (
            <div className="divide-y divide-border">
              {visibleRows.map((invoice) => (
                <div key={invoice.id} className="grid gap-3 px-4 py-4 text-sm md:grid-cols-[.8fr_1.3fr_.8fr_.7fr_.8fr_1fr] md:items-center md:px-5 [&>*]:min-w-0">
                  <div className="flex items-center justify-between gap-3 md:block">
                    <span className="font-mono text-[10px] uppercase text-muted-foreground md:hidden">number</span>
                    <span className="font-mono text-xs">{invoice.number}</span>
                  </div>
                  <div className="min-w-0">
                    <div className="truncate font-medium">{invoice.customerName}</div>
                    <div className="truncate font-mono text-[11px] text-muted-foreground">{invoice.customerEmail}</div>
                  </div>
                  <div className="flex items-center justify-between gap-3 md:block">
                    <span className="font-mono text-[10px] uppercase text-muted-foreground md:hidden">total</span>
                    <span className="font-semibold">{money(invoice.total, invoice.currency)}</span>
                  </div>
                  <div className="flex items-center justify-between gap-3 md:block">
                    <span className="font-mono text-[10px] uppercase text-muted-foreground md:hidden">status</span>
                    <StatusBadge status={invoice.status} />
                  </div>
                  <div className="flex items-center justify-between gap-3 text-muted-foreground md:block">
                    <span className="font-mono text-[10px] uppercase md:hidden">due</span>
                    <span>{invoice.dueDate ? new Date(invoice.dueDate).toLocaleDateString() : 'On receipt'}</span>
                  </div>
                  <div className="grid grid-cols-3 gap-1.5 sm:flex sm:flex-wrap">
                    <Button size="sm" variant="outline" className="h-8 rounded-full px-2" onClick={() => window.open(`${API_BASE}/api/v5/invoices/${invoice.id}/pdf`, '_blank', 'noopener')}>PDF</Button>
                    <Button size="sm" variant="outline" className="h-8 rounded-full px-2" disabled={Boolean(invoiceBusy[invoice.id])} aria-busy={invoiceBusy[invoice.id] === 'send'} onClick={() => void runInvoiceAction(invoice, 'send')}>
                      {invoiceBusy[invoice.id] === 'send' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : invoice.sentAt ? 'Sent' : 'Send'}
                    </Button>
                    <Button size="sm" className="h-8 rounded-full px-2" disabled={Boolean(invoiceBusy[invoice.id]) || invoice.status === 'paid'} aria-busy={invoiceBusy[invoice.id] === 'paid'} onClick={() => void runInvoiceAction(invoice, 'paid')}>
                      {invoiceBusy[invoice.id] === 'paid' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Paid'}
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
          </TableFrame>
          <PaginationControls page={page} total={total} pageSize={pageSize} onPage={setPage} />
        </DashPanel>
      </div>

      <InvoiceSentNotice notice={sentNotice} onClose={closeSentNotice} />

      {modalOpen && (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-black/60 backdrop-blur-sm">
          <div className="flex min-h-full items-start justify-center p-4 sm:items-center">
            <div className="my-8 w-full max-w-xl overflow-x-hidden rounded-2xl border border-border bg-card p-4 shadow-2xl sm:p-6">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h2 className="text-base font-semibold">Create invoice</h2>
                  <p className="mt-0.5 text-xs text-muted-foreground">Add one or more invoice items, then send or download it from the list.</p>
                </div>
                <button type="button" onClick={() => setModalOpen(false)} className="rounded-xl p-1 text-muted-foreground hover:bg-muted hover:text-foreground max-lg:p-2.5"><X className="h-4 w-4" /></button>
              </div>

              <div className="mt-4 grid gap-2.5 sm:grid-cols-2">
                <label className="grid gap-1 text-xs font-medium text-muted-foreground">Customer name
                  <input value={form.customerName} onChange={(e) => setForm((current) => ({ ...current, customerName: e.target.value }))} className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-sm text-foreground outline-none focus:ring-2 focus:ring-ring" />
                </label>
                <label className="grid gap-1 text-xs font-medium text-muted-foreground">Customer email
                  <input type="email" value={form.customerEmail} onChange={(e) => setForm((current) => ({ ...current, customerEmail: e.target.value }))} className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-sm text-foreground outline-none focus:ring-2 focus:ring-ring" />
                </label>
              </div>

              <div className="mt-2.5 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                <label className="col-span-2 grid gap-1 text-xs font-medium text-muted-foreground sm:col-span-1">Due date
                  <input type="date" value={form.dueDate} onChange={(e) => setForm((current) => ({ ...current, dueDate: e.target.value }))} className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-sm text-foreground outline-none focus:ring-2 focus:ring-ring" />
                </label>
                <label className="grid gap-1 text-xs font-medium text-muted-foreground">Tax
                  <div className="relative">
                    <input type="number" min="0" max="100" step="any" inputMode="decimal" placeholder="0" value={form.tax} onChange={(e) => setForm((current) => ({ ...current, tax: e.target.value }))} className="w-full rounded-lg border border-border bg-background py-1.5 pl-2.5 pr-6 text-sm text-foreground outline-none focus:ring-2 focus:ring-ring" />
                    <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">%</span>
                  </div>
                </label>
                <label className="grid gap-1 text-xs font-medium text-muted-foreground">Discount
                  <div className="relative">
                    <input type="number" min="0" max="100" step="any" inputMode="decimal" placeholder="0" value={form.discount} onChange={(e) => setForm((current) => ({ ...current, discount: e.target.value }))} className="w-full rounded-lg border border-border bg-background py-1.5 pl-2.5 pr-6 text-sm text-foreground outline-none focus:ring-2 focus:ring-ring" />
                    <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">%</span>
                  </div>
                </label>
              </div>

              <div className="mt-5 flex items-center gap-2">
                <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Line items</span>
                <div className="h-px flex-1 bg-border" />
              </div>

              <div className="mt-2.5 space-y-2">
                {form.items.map((item, index) => (
                  <div key={index} className="grid grid-cols-[4.5rem_minmax(0,1fr)_2rem] items-end gap-1.5 sm:grid-cols-[minmax(0,1fr)_3.5rem_5.5rem_1.75rem]">
                    <label className="col-span-3 grid grid-cols-1 gap-1 text-[11px] text-muted-foreground sm:col-span-1">
                      {index === 0 && 'Item'}
                      <input value={item.description} onChange={(e) => updateItem(index, 'description', e.target.value)} className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-sm text-foreground outline-none focus:ring-2 focus:ring-ring" />
                    </label>
                    <label className="grid grid-cols-1 gap-1 text-[11px] text-muted-foreground">
                      {index === 0 && 'Qty'}
                      <input type="number" min="1" value={item.quantity} onChange={(e) => updateItem(index, 'quantity', e.target.value)} className="rounded-lg border border-border bg-background px-2 py-1.5 text-sm text-foreground outline-none focus:ring-2 focus:ring-ring" />
                    </label>
                    <label className="grid grid-cols-1 gap-1 text-[11px] text-muted-foreground">
                      {index === 0 && 'Unit price'}
                      <div className="relative">
                        <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">₵</span>
                        <input type="number" min="0" value={item.unitPrice} onChange={(e) => updateItem(index, 'unitPrice', e.target.value)} className="w-full rounded-lg border border-border bg-background py-1.5 pl-5 pr-1.5 text-sm text-foreground outline-none focus:ring-2 focus:ring-ring" />
                      </div>
                    </label>
                    <Button type="button" variant="outline" size="sm" className="h-8 w-8 rounded-lg p-0" disabled={form.items.length === 1} onClick={() => removeItem(index)}><Trash2 className="h-3.5 w-3.5" /></Button>
                  </div>
                ))}
                <Button type="button" variant="outline" size="sm" className="rounded-full" onClick={addItem}><Plus className="h-3.5 w-3.5" /> Add item</Button>
              </div>

              {(() => {
                const totals = invoicePreview(form)
                const currency = 'GHS'
                return (
                  <div className="mt-5 space-y-1.5 rounded-xl border border-border bg-background/60 px-3.5 py-3 text-sm tabular-nums">
                    <div className="flex justify-between text-muted-foreground"><span>Subtotal</span><span>{money(totals.subtotal, currency)}</span></div>
                    {totals.discountRate > 0 && <div className="flex justify-between text-muted-foreground"><span>Discount ({totals.discountRate}%)</span><span>−{money(totals.discount, currency)}</span></div>}
                    {totals.taxRate > 0 && <div className="flex justify-between text-muted-foreground"><span>Tax ({totals.taxRate}%)</span><span>{money(totals.tax, currency)}</span></div>}
                    <div className="flex justify-between border-t border-border pt-1.5 font-semibold"><span>Total</span><span>{money(totals.total, currency)}</span></div>
                    {totals.invalid && <p className="text-xs text-destructive">Tax and discount must be between 0 and 100%.</p>}
                  </div>
                )
              })()}

              <Button onClick={() => void create()} disabled={!tenantId || saving} className="mt-4 w-full rounded-full">{saving ? 'Creating...' : 'Create invoice'}</Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function StoreTab({ stores, activeStore, onSelectStore, onStoreDeleted, reloadStores }: {
  stores: StoreData[]; activeStore: StoreData | null
  onSelectStore: (s: StoreData) => void; onStoreDeleted: (id: string) => void
  deleteStoreAppsFromCore?: (tenantId: string) => Promise<string>; reloadStores: () => Promise<void>
}) {
  const [storeToDelete, setStoreToDelete] = useState<StoreData | null>(null)
  const [storePage, setStorePage] = useState(1)
  const storePageSize = 6
  // The open project is added if the list has not caught up with it yet, but a chat is never a store.
  const visibleStores = activeStore && !isConversationOnly(activeStore) && !stores.some((s) => s.id === activeStore.id || s.slug === activeStore.slug) ? [activeStore, ...stores] : stores
  const paginatedStores = visibleStores.slice((storePage - 1) * storePageSize, storePage * storePageSize)

  useEffect(() => { setStorePage(1) }, [activeStore, stores.length])

  // The server removes the whole workspace itself (and keeps retrying if the sandbox is asleep), so the browser no
  // longer has to wake the sandbox first. That wake-up was what made deleting fail. A store that is already gone
  // counts as deleted, which makes this safe to retry.
  const deleteStore = useCallback(async (store: StoreData): Promise<string | null> => {
    const id = store.id ?? store.slug
    const traceId = globalThis.crypto?.randomUUID?.() ?? ''
    const { error, status } = await apiFetch<{ success: boolean }>(`/api/v5/seltra/store/${encodeURIComponent(id)}`, {
      method: 'DELETE', headers: traceId ? { 'x-seltra-run-id': traceId } : {},
    })
    if (!error || status === 404) return null
    return status ? error : 'Seltra could not be reached. Check your connection.'
  }, [])

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="mx-auto max-w-6xl px-4 py-5 sm:px-5">
        <div className="mb-6 flex items-start justify-between gap-4">
          <PageHeader title="Store" subtitle="Your merchant storefronts and generated catalogs." />
          <Button variant="outline" size="sm" className="rounded-xl border-white/10" onClick={() => void reloadStores()}>Refresh</Button>
        </div>
        {visibleStores.length === 0 ? (
          <DashPanel>
            <EmptyArtwork size="page" icon={DASH_ICONS.store} text="Launch a store from Home to start customizing." />
          </DashPanel>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {paginatedStores.map((store) => {
              const providers = (store as StoreData & { paymentProviders?: { provider: string }[] }).paymentProviders?.map((p) => p.provider).join(' / ') || 'Moolre'
              const active = activeStore?.id === store.id || activeStore?.slug === store.slug
              return (
                <div key={store.id ?? store.slug} className={`group relative flex flex-col overflow-hidden rounded-2xl border transition-all hover:-translate-y-0.5 hover:shadow-lg ${active ? 'border-primary/60 bg-primary/5' : 'border-border bg-card/40 hover:border-primary/40'}`}>
                  <button type="button" onClick={() => onSelectStore(store)} className="flex-1 p-5 pb-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    <div className="mb-3 flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h2 className="truncate text-[15px] font-semibold">{store.name}</h2>
                        <p className="break-words font-mono text-[11px] text-primary">{store.slug}.seltra.co</p>
                      </div>
                      <span className="shrink-0 rounded-full border border-border px-2.5 py-1 font-mono text-[10px] text-muted-foreground">{(store as StoreData & { status?: string }).status ?? 'active'}</span>
                    </div>
                    <p className="line-clamp-2 text-sm text-muted-foreground">{store.targetAudience || store.businessType || 'AI-generated Seltra storefront'}</p>
                    <div className="mt-4 grid grid-cols-2 gap-2 text-xs">
                      <div className="rounded-xl bg-background/60 p-2.5">
                        <div className="font-mono text-[10px] text-muted-foreground">products</div>
                        <div className="mt-0.5 font-semibold">{Array.isArray(store.products) ? store.products.length : 0}</div>
                      </div>
                      <div className="rounded-xl bg-background/60 p-2.5">
                        <div className="font-mono text-[10px] text-muted-foreground">payments</div>
                        <div className="mt-0.5 truncate font-semibold">{providers}</div>
                      </div>
                    </div>
                  </button>
                  <div className="flex items-center justify-between gap-2 border-t border-border/70 px-4 py-2.5">
                    <button type="button" onClick={() => onSelectStore(store)} className="rounded-lg px-2.5 py-2 text-[13px] font-medium text-foreground/80 transition-colors hover:bg-muted hover:text-foreground">Open</button>
                    <button type="button" onClick={() => setStoreToDelete(store)} aria-label={`Delete ${store.name}`}
                      className="grid h-11 w-11 place-items-center rounded-xl border border-red-500/20 bg-red-500/[0.07] text-red-400 transition-colors hover:border-red-500/50 hover:bg-red-500/15 hover:text-red-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400 active:scale-95">
                      <Trash2 className="h-[18px] w-[18px]" />
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        )}
        <PaginationControls page={storePage} total={visibleStores.length} pageSize={storePageSize} onPage={setStorePage} />
      </div>
      {storeToDelete && (
        <DeleteStoreDialog
          name={storeToDelete.name}
          onCancel={() => setStoreToDelete(null)}
          onDelete={() => deleteStore(storeToDelete)}
          onDeleted={() => {
            const gone = storeToDelete
            setStoreToDelete(null)
            onStoreDeleted(gone.id ?? gone.slug)
            toast.success(`${gone.name} deleted`)
          }}
        />
      )}
    </div>
  )
}

// ── Order detail modal ──────────────────────────────────────────────────────────
function OrderDetailModal({ order, productImages, updating, onStatusChange, onClose }: {
  order: OrderRecord
  productImages: Record<string, string>
  updating: boolean
  onStatusChange: (status: string) => void
  onClose: () => void
}) {
  const items = Array.isArray(order.items) ? order.items : []
  const isPaid = hasConfirmedPayment(order)
  const shippingParts = [order.shippingAddress, order.shippingCity, order.shippingCountry].filter(Boolean)

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-black/60 backdrop-blur-sm">
      <div className="flex min-h-full items-start justify-center p-3 sm:items-center sm:p-4">
        <div className="my-4 w-full max-w-2xl overflow-hidden rounded-2xl border border-border bg-card shadow-2xl sm:my-8">
          <div className="flex items-start justify-between gap-4 border-b border-border px-5 py-4">
            <div className="min-w-0">
              <h2 className="truncate text-base font-semibold">Order {(order.paymentRef ?? order.paystackRef) ?? order.id}</h2>
              <p className="mt-0.5 text-xs text-muted-foreground">{new Date(order.createdAt).toLocaleString()}</p>
            </div>
            <button type="button" onClick={onClose} className="flex-shrink-0 rounded-xl p-1 text-muted-foreground hover:bg-muted hover:text-foreground max-lg:p-2.5">
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="max-h-[75vh] overflow-y-auto px-5 py-5">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-xl border border-border bg-background/60 p-3">
                <div className="font-mono text-[10px] uppercase text-muted-foreground">Customer</div>
                <div className="mt-1 truncate text-sm font-medium">{order.customerName || 'Unnamed customer'}</div>
                <div className="truncate font-mono text-xs text-muted-foreground">{order.customerEmail}</div>
                {order.customerPhone && <div className="mt-1 font-mono text-xs text-muted-foreground">{order.customerPhone}</div>}
              </div>
              <div className="rounded-xl border border-border bg-background/60 p-3">
                <div className="font-mono text-[10px] uppercase text-muted-foreground">Shipping</div>
                <div className="mt-1 text-sm">{shippingParts.length ? shippingParts.join(', ') : 'No shipping address provided'}</div>
              </div>
            </div>

            <div className="mt-4 flex flex-wrap items-center gap-2">
              <StatusBadge status={isPaid ? 'paid' : 'awaiting'} />
              <select
                value={order.status}
                disabled={updating}
                onChange={(e) => onStatusChange(e.target.value)}
                className="h-8 rounded-lg border border-border bg-background px-2 font-mono text-xs outline-none focus:ring-2 focus:ring-ring disabled:opacity-50"
              >
                {!ORDER_STATUSES.includes(order.status) && <option value={order.status}>{order.status}</option>}
                {ORDER_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
              <span className="font-mono text-[11px] text-muted-foreground">Ref: {(order.paymentRef ?? order.paystackRef) ?? order.id}</span>
            </div>

            <div className="mt-5">
              <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Items ({items.length})</div>
              <div className="space-y-2">
                {items.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No item details recorded for this order.</p>
                ) : items.map((item, index) => {
                  const image = item.productId ? productImages[item.productId] : undefined
                  const lineTotal = Number(item.price || 0) * Number(item.quantity || 1)
                  return (
                    <div key={`${item.productId ?? item.productName ?? 'item'}-${index}`} className="flex items-center gap-3 rounded-xl border border-border bg-background/60 p-3">
                      <div className="h-14 w-14 flex-shrink-0 overflow-hidden rounded-lg bg-card/60">
                        {image ? (
                          <img src={image} alt={item.productName || 'Product'} className="h-full w-full object-cover" />
                        ) : (
                          <div className="grid h-full w-full place-items-center text-muted-foreground/30">
                            <Package className="h-6 w-6" />
                          </div>
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-medium">{item.productName || 'Product'}</div>
                        <div className="text-xs text-muted-foreground">Qty {item.quantity} | {money(item.price, order.currency)} each</div>
                      </div>
                      <div className="flex-shrink-0 text-sm font-semibold">{money(lineTotal, order.currency)}</div>
                    </div>
                  )
                })}
              </div>
            </div>

            <div className="mt-5 space-y-1.5 rounded-xl border border-border bg-background/60 p-3 text-sm">
              {order.shippingFee != null && Number(order.shippingFee) > 0 && (
                <>
                  <div className="flex items-center justify-between text-xs text-muted-foreground">
                    <span>Products</span>
                    <span>{money(Number(order.totalAmount) - Number(order.shippingFee), order.currency)}</span>
                  </div>
                  <div className="flex items-center justify-between text-xs text-muted-foreground">
                    <span>Delivery</span>
                    <span>{money(order.shippingFee, order.currency)}</span>
                  </div>
                </>
              )}
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">Order total</span>
                <span className="font-semibold">{money(order.totalAmount, order.currency)}</span>
              </div>
              {order.seltraFee != null && (
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>Seltra fee{Number(order.totalAmount) > 0 ? ` (${Math.round((Number(order.seltraFee) / Number(order.totalAmount)) * 1000) / 10}%)` : ''}</span>
                  <span>- {money(order.seltraFee, order.currency)}</span>
                </div>
              )}
              {order.merchantAmount != null && (
                <div className="flex items-center justify-between border-t border-border pt-1.5 text-sm">
                  <span className="text-muted-foreground">You receive</span>
                  <span className="font-semibold text-[#3ddc84]">{money(order.merchantAmount, order.currency)}</span>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

function OrdersTab({ activeStore, onCreateStore }: { activeStore: StoreData | null; onCreateStore?: () => void }) {
  const [updatingId, setUpdatingId] = useState<string | null>(null)
  const [page, setPage] = useState(1)
  const [viewingOrder, setViewingOrder] = useState<OrderRecord | null>(null)
  const pageSize = 8
  const liveTick = useTabTick(storeIdOf(activeStore))

  const tenantId = storeIdOf(activeStore)
  const listPath = tabPaths.orders(tenantId, page, pageSize)
  const { data: list, loading } = useTabData<Paginated<OrderRecord>>(listPath, liveTick)
  const rows = list?.data ?? []
  const visibleRows = rows
  const total = list?.total ?? 0
  useEffect(() => { setPage(1) }, [tenantId])

  // Product photos for the order window, keyed by product.
  const { data: catalog } = useTabData<Paginated<ProductRecord>>(tenantId ? tabPaths.products(tenantId, 1, 500) : null)
  const productImages = useMemo(() => {
    const map: Record<string, string> = {}
    ;(catalog?.data ?? []).forEach((product) => {
      const image = product.images?.find((i) => i.isPrimary)?.url ?? product.images?.[0]?.url
      if (image) map[product.id] = image
    })
    return map
  }, [catalog])

  const updateOrderStatus = async (order: OrderRecord, status: string) => {
    setUpdatingId(order.id)
    const { data, error } = await apiFetch<OrderRecord>(`/api/v5/orders/${encodeURIComponent(order.id)}/status`, {
      method: 'PATCH', body: JSON.stringify({ status, tenantId: storeIdOf(activeStore) }),
    })
    setUpdatingId(null)
    if (error) { toast.error(error); return }
    updateTabData<Paginated<OrderRecord>>(listPath, (current) => ({ ...current, data: (current.data ?? []).map((item) => item.id === order.id ? { ...item, status: data?.status ?? status } : item) }))
    setViewingOrder((current) => current && current.id === order.id ? { ...current, status: data?.status ?? status } : current)
    toast.success('Order status updated')
  }

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="mx-auto max-w-6xl px-4 py-5 sm:px-5">
        <PageHeader title="Orders" subtitle="Every checkout your agent has processed." />
        <DashPanel className="mt-6">
          <div className="flex items-center justify-between px-4 pt-3.5">
            <h2 className="text-[15px] font-semibold text-[#3ddc84]">Sales</h2>
            <span className="text-sm text-white/55">Sort: Customer <ChevronDown className="ml-1 inline h-4 w-4" /></span>
          </div>
          <TableFrame>
          <div className="hidden md:block">
            <GridHeader cols="grid-cols-[.9fr_1.3fr_.6fr_.8fr_1.1fr_.7fr]" items={['order ref', 'customer', 'items', 'amount', 'status', '']} />
          </div>
          {loading ? <EmptyRows text="Loading orders…" /> : rows.length === 0 ? (
            <EmptyArtwork icon={DASH_ICONS.store} text={activeStore ? 'Orders appear after your first sale.' : 'Select or create a store first.'} action={!activeStore && onCreateStore ? <CreateStoreButton onClick={onCreateStore} /> : undefined} />
          ) : (
            <div className="divide-y divide-border">
              {visibleRows.map((order) => {
                const ref = (order.paymentRef ?? order.paystackRef) ?? order.id
                return (
                  <div key={order.id} className="px-4 py-4 text-sm md:grid md:grid-cols-[.9fr_1.3fr_.6fr_.8fr_1.1fr_.7fr] md:items-center md:gap-3 md:px-5 md:[&>*]:min-w-0">
                    {/* ── Mobile card layout ── */}
                    <div className="flex items-start justify-between gap-3 md:hidden">
                      <div className="min-w-0">
                        <div className="truncate font-medium">{order.customerName || order.customerEmail}</div>
                        <div className="truncate font-mono text-[11px] text-muted-foreground">{order.customerEmail}</div>
                      </div>
                      <span className="flex-shrink-0 font-mono text-xs text-muted-foreground" title={ref}>{shortOrderRef(ref)}</span>
                    </div>
                    <div className="mt-2 flex items-center justify-between text-xs text-muted-foreground md:hidden">
                      <span>{order.items?.length ?? 0} items</span>
                      <span className="font-semibold text-foreground">{money(order.totalAmount, order.currency)}</span>
                    </div>
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 md:hidden">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <StatusBadge status={hasConfirmedPayment(order) ? 'paid' : 'awaiting'} />
                        <select value={order.status} disabled={updatingId === order.id}
                          onChange={(e) => void updateOrderStatus(order, e.target.value)}
                          className="h-8 rounded-lg border border-border bg-background px-2 font-mono text-xs outline-none focus:ring-2 focus:ring-ring disabled:opacity-50">
                          {!ORDER_STATUSES.includes(order.status) && <option value={order.status}>{order.status}</option>}
                          {ORDER_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
                        </select>
                      </div>
                      <Button type="button" size="sm" variant="outline" className="h-8 gap-1.5 rounded-full px-3" onClick={() => setViewingOrder(order)}>
                        <Eye className="h-3.5 w-3.5" /> View
                      </Button>
                    </div>

                    {/* ── Desktop grid cells ── */}
                    <div className="hidden min-w-0 md:block">
                      <span className="truncate font-mono text-xs" title={ref}>{shortOrderRef(ref)}</span>
                    </div>
                    <div className="hidden min-w-0 md:block">
                      <div className="truncate font-medium">{order.customerName || order.customerEmail}</div>
                      <div className="truncate font-mono text-[11px] text-muted-foreground">{order.customerEmail}</div>
                    </div>
                    <div className="hidden md:block">{order.items?.length ?? 0} items</div>
                    <div className="hidden font-semibold md:block">{money(order.totalAmount, order.currency)}</div>
                    <div className="hidden min-w-0 md:flex md:flex-col md:items-start md:gap-1.5">
                      <StatusBadge status={hasConfirmedPayment(order) ? 'paid' : 'awaiting'} />
                      <select value={order.status} disabled={updatingId === order.id}
                        onChange={(e) => void updateOrderStatus(order, e.target.value)}
                        className="h-8 w-full max-w-[130px] rounded-lg border border-border bg-background px-2 font-mono text-xs outline-none focus:ring-2 focus:ring-ring disabled:opacity-50">
                        {!ORDER_STATUSES.includes(order.status) && <option value={order.status}>{order.status}</option>}
                        {ORDER_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
                      </select>
                    </div>
                    <div className="hidden md:flex md:items-center md:justify-end">
                      <Button type="button" size="sm" variant="outline" className="h-8 gap-1.5 rounded-full px-3" onClick={() => setViewingOrder(order)}>
                        <Eye className="h-3.5 w-3.5" /> View
                      </Button>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
          </TableFrame>
          <PaginationControls page={page} total={total} pageSize={pageSize} onPage={setPage} />
        </DashPanel>
      </div>
      {viewingOrder && (
        <OrderDetailModal
          order={viewingOrder}
          productImages={productImages}
          updating={updatingId === viewingOrder.id}
          onStatusChange={(status) => void updateOrderStatus(viewingOrder, status)}
          onClose={() => setViewingOrder(null)}
        />
      )}
    </div>
  )
}

function SalesTab({ activeStore }: { activeStore: StoreData | null }) {
  const [range, setRange] = useState<InsightsRange>('7d')
  const [page, setPage] = useState(1)
  const pageSize = 8
  const tenantId = storeIdOf(activeStore)
  const liveTick = useTabTick(tenantId)
  const { data: overview } = useTabData<InsightsOverview>(insightsPath(tenantId, range), liveTick)
  const listPath = tenantId ? tabPaths.sales(tenantId, page, range) : null
  const { data: list, loading } = useTabData<Paginated<OrderRecord>>(listPath, liveTick)
  useEffect(() => { setPage(1) }, [tenantId, range])

  const filteredRows = list?.data ?? []
  const total = list?.total ?? 0
  const storeUrl = storefrontUrl(activeStore)
  const SALES_RANGES: Array<[InsightsRange, string]> = [['7d', 'Last 7 days'], ['30d', '30 days'], ['90d', '90 days'], ['all', 'All time']]

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="mx-auto max-w-6xl px-4 py-5 sm:px-5">
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <PageHeader title="Sales" subtitle="Paid orders, revenue, and merchant proceeds." />
          <div className="hidden flex-wrap gap-2 lg:flex">
            {SALES_RANGES.map(([id, label]) => (
              <Button key={id} size="sm" className="rounded-lg" variant={range === id ? 'default' : 'outline'} onClick={() => setRange(id)}>{label}</Button>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <MetricCard label="revenue" value={overview ? money(overview?.revenue.period ?? 0) : '—'} change={overview ? overview.revenue.changePct : undefined} hint={overview ? `${money(overview.revenue.today)} today` : undefined} fresh={(overview?.revenue.period ?? 0) > 0} />
          <MetricCard label="orders count" value={overview ? String(overview?.orders.paid ?? 0) : '—'} change={overview ? overview.orders.changePct : undefined} fresh={(overview?.orders.paid ?? 0) > 0} />
          <MetricCard label="avg order value" value={overview ? money(overview?.orders.averageValue ?? 0) : '—'} />
          <MetricCard label="pending disbursement" value={overview ? money(overview?.ledgerBalance ?? 0) : '—'} hint={overview && overview.revenue.seltraFees > 0 ? `${money(overview.revenue.seltraFees)} Seltra fees this period` : undefined} />
        </div>
        <DashPanel className="mt-5">
          {loading ? <EmptyRows text="Loading sales…" /> : filteredRows.length === 0 ? (
            <EmptyArtwork size="page" icon={DASH_ICONS.tag} text="Your first sale is coming. Share your store link to get started." />
          ) : <OrderList rows={filteredRows} amountField="merchant" />}
          {!loading && filteredRows.length === 0 && storeUrl && (
            <div className="flex flex-wrap items-center justify-center gap-2 px-4 pb-3">
              <code className="rounded-xl border border-white/10 bg-black/20 px-2 py-1 text-xs">{storeUrl}</code>
              <Button size="sm" variant="outline" className="rounded-full" onClick={() => void navigator.clipboard.writeText(storeUrl).then(() => toast.success('Store URL copied'))}>
                <Copy className="h-3.5 w-3.5" /> Copy
              </Button>
            </div>
          )}
          <PaginationControls page={page} total={total} pageSize={pageSize} onPage={setPage} />
        </DashPanel>
      </div>
    </div>
  )
}

function PaymentsTab({ activeStore, onNavigate }: { activeStore: StoreData | null; onNavigate?: (tab: string) => void }) {
  const [modalOpen, setModalOpen] = useState(false)
  const [step, setStep] = useState<'amount' | 'otp'>('amount')
  const [amount, setAmount] = useState('')
  const [disbursementId, setDisbursementId] = useState('')
  const [otp, setOtp] = useState('')
  const [processing, setProcessing] = useState(false)
  const [txPage, setTxPage] = useState(1)
  const txPageSize = 8
  const liveTick = useTabTick(storeIdOf(activeStore))

  const tenantKey = storeIdOf(activeStore)
  const { data: ledger, loading, reload: loadLedger } = useTabData<Ledger>(tabPaths.ledger(tenantKey, txPage), liveTick)
  const balance = Number(ledger?.balance ?? 0)
  const currency = ledger?.currency ?? 'GHS'
  const transactions = ledger?.transactions ?? []
  const txTotal = ledger?.total ?? 0
  useEffect(() => { setTxPage(1) }, [tenantKey])

  const requestDisbursement = async () => {
    const tenantId = storeIdOf(activeStore)
    if (!tenantId || processing) return
    const numericAmount = Number(amount)
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) { toast.error('Enter the amount you want to disburse'); return }
    setProcessing(true)
    const { data, error } = await apiFetch<{ success: boolean; disbursementId: string }>('/api/v5/payment/disbursement/request', {
      method: 'POST',
      body: JSON.stringify({ tenantId, amount: numericAmount.toFixed(2) }),
    })
    setProcessing(false)
    if (error || !data?.disbursementId) { toast.error(error || 'Could not request disbursement'); return }
    setDisbursementId(data.disbursementId)
    setStep('otp')
    toast.success('Disbursement OTP sent')
  }

  // Runs as soon as the sixth digit is entered; the boxes show verifying, then success or the error.
  const confirmDisbursement = async (code: string): Promise<OtpResult> => {
    const tenantId = storeIdOf(activeStore)
    if (!tenantId || !disbursementId || code.length < 6 || processing) return { ok: false, message: 'Something is missing. Close this and try again.' }
    setProcessing(true)
    const { error } = await apiFetch('/api/v5/payment/disbursement/confirm', {
      method: 'POST',
      body: JSON.stringify({ tenantId, disbursementId, otp: code }),
    })
    setProcessing(false)
    if (error) return { ok: false, message: error }
    window.setTimeout(() => { setModalOpen(false); setDisbursementId(''); setOtp(''); setAmount(''); setStep('amount') }, 700)
    await loadLedger()
    toast.success('Disbursement sent and ledger debited')
    return { ok: true }
  }

  const openDisbursementModal = () => {
    if (payoutInfo && !payoutInfo.payoutReady) {
      const open = () => { try { sessionStorage.setItem(SETTINGS_SECTION_KEY, 'workflow') } catch { /* ignore */ } onNavigate?.('settings') }
      toast.error(`Add a payout account for ${activeStore?.name ?? 'this store'}`, { description: 'Payout details are saved per store. Add a Mobile Money or bank account in Settings, then come back.', action: { label: 'Open store settings', onClick: open } })
      return
    }
    setAmount(balance > 0 ? balance.toFixed(2) : '')
    setOtp('')
    setDisbursementId('')
    setStep('amount')
    setModalOpen(true)
  }

  const visibleTransactions = transactions
  const { data: payoutInfo } = useTabData<InsightsOverview>(insightsPath(storeIdOf(activeStore), '7d'))

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="mx-auto max-w-6xl px-4 py-5 sm:px-5">
        <PageHeader title="Payments" subtitle="Subsidiary ledger balance and transaction history." />
        <div className="mt-6 flex flex-wrap items-center justify-between gap-4">
          <div className="rounded-2xl border border-[#30A66F] bg-[#21211f] px-5 py-4">
            <div className="text-[11px] font-medium uppercase tracking-[0.08em] text-white/45">Merchant balance</div>
            <div className="mt-2 flex items-baseline gap-3">
              <div className="text-[1.15rem] font-semibold leading-none text-white">{ledger ? money(balance, currency) : '—'}</div>
              <div className="text-sm text-[#3ddc84]">Subsidiary account</div>
            </div>
          </div>
          <Button disabled={!activeStore || balance <= 0 || processing} onClick={openDisbursementModal} className={dashActionClass()}>
            {processing ? 'Working...' : 'Request Disbursement'} <Plus className="h-4 w-4" />
          </Button>
        </div>
        <DashPanel className="mt-5">
          <TableFrame>
          <div className="hidden md:block">
            <GridHeader cols={TRANSACTION_COLUMNS} items={['transaction', 'amount', 'status', 'balance', 'date']} />
          </div>
          {loading ? <EmptyRows text="Loading transactions…" /> : transactions.length === 0 ? <EmptyArtwork icon={DASH_ICONS.coins} text={activeStore && !ledger ? 'Could not load your transactions. Refresh to try again.' : 'No ledger transactions yet.'} /> : (
            <div className="divide-y divide-white/[0.06]">
              {visibleTransactions.map((tx) => <TransactionRow key={tx.id} tx={tx} money={money} orderRef={shortOrderRef} />)}
            </div>
          )}
          </TableFrame>
          <PaginationControls page={txPage} total={txTotal} pageSize={txPageSize} onPage={setTxPage} />
        </DashPanel>
      </div>
      {modalOpen && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 px-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-border bg-card p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="text-lg font-semibold">{step === 'amount' ? 'Request disbursement' : 'Confirm disbursement'}</h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  {step === 'amount' ? `Choose an amount. ${money(50, currency)} must remain in your balance.` : `Enter the OTP sent by SMS to release ${money(Number(amount || 0), currency)}.`}
                </p>
              </div>
              <button type="button" onClick={() => { setModalOpen(false); setStep('amount') }} className="rounded-xl p-1 text-muted-foreground hover:bg-muted hover:text-foreground max-lg:p-2.5"><X className="h-4 w-4" /></button>
            </div>
            {step === 'amount' ? (
              <>
                <label className="mt-4 grid gap-1.5 text-sm">Amount to disburse
                  <input value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ''))}
                    inputMode="decimal" className="rounded-xl border border-border bg-background px-3 py-2 font-mono text-sm outline-none focus:ring-2 focus:ring-ring" />
                </label>
                <div className="mt-2 flex items-center justify-between text-xs text-muted-foreground">
                  <span>Available: {money(balance, currency)}</span>
                  <span>Maximum: {money(Math.max(0, balance - 50), currency)}</span>
                </div>
                <Button onClick={() => void requestDisbursement()} disabled={processing || !amount} className="mt-5 w-full rounded-full">
                  {processing ? 'Sending OTP...' : 'Send OTP'}
                </Button>
              </>
            ) : (
              <>
                <div className="mt-4">
                  <p className="mb-2 text-sm">Disbursement OTP</p>
                  <OtpInput tone="dark" value={otp} onChange={setOtp} onComplete={confirmDisbursement} label="6-digit disbursement code" />
                  <p className="mt-1 text-xs text-muted-foreground">The money is sent as soon as the code is right.</p>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

function ProductsTab({ activeStore }: { activeStore: StoreData | null }) {
  const [editingProduct, setEditingProduct] = useState<ProductRecord | null>(null)
  const [editBuf, setEditBuf]   = useState<Partial<ProductRecord>>({})
  const [saving, setSaving]     = useState(false)
  const [uploading, setUploading] = useState(false)
  const [adding, setAdding]     = useState(false)
  const [newProduct, setNewProduct] = useState({ name: '', price: '', description: '', category: '' })
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'draft' | 'archived'>('all')
  const [saveError, setSaveError] = useState<string | null>(null)
  const pageSize = 9

  const storeId = storeIdOf(activeStore)

  useEffect(() => {
    const handle = window.setTimeout(() => { setDebouncedSearch(search.trim()); setPage(1) }, 300)
    return () => window.clearTimeout(handle)
  }, [search])

  const listPath = storeId ? tabPaths.products(storeId, page, pageSize, debouncedSearch, statusFilter) : null
  const { data: list, loading, reload: load } = useTabData<Paginated<ProductRecord>>(listPath)
  const products = list?.data ?? []
  const total = list?.total ?? 0
  const setProducts = (change: (current: ProductRecord[]) => ProductRecord[], added = 0) =>
    updateTabData<Paginated<ProductRecord>>(listPath, (current) => ({ ...current, data: change(current.data ?? []), total: (current.total ?? 0) + added }))
  useEffect(() => { setPage(1) }, [storeId])

  const startEdit = (p: ProductRecord) => {
    setEditingProduct(p)
    setSaveError(null)
    setEditBuf({
      sku: p.sku ?? '',
      compareAtPrice: p.compareAtPrice ?? '',
      status: p.status ?? 'active',
      trackInventory: Boolean(p.trackInventory),
      quantity: p.quantity ?? null,
      seoTitle: p.seoTitle ?? '',
      seoDescription: p.seoDescription ?? '',
      name: p.name,
      price: p.price,
      description: p.description ?? '',
      category: p.category ?? '',
      variants: p.variants?.map((variant) => ({ id: variant.id, name: variant.name, value: variant.value })) ?? [],
    })
  }
  const cancelEdit = () => { setEditingProduct(null); setEditBuf({}); setSaveError(null) }

  const saveEdit = async () => {
    if (!storeId || !editingProduct) return
    setSaving(true)
    const { data, error } = await apiFetch<ProductRecord>(`/api/v5/seltra/store/${encodeURIComponent(storeId)}/products/${encodeURIComponent(editingProduct.id)}`, {
      method: 'PATCH',
      body: JSON.stringify({
        name: editBuf.name,
        price: String(editBuf.price),
        description: editBuf.description,
        category: editBuf.category,
        sku: editBuf.sku ? String(editBuf.sku).trim() : null,
        compareAtPrice: editBuf.compareAtPrice === '' || editBuf.compareAtPrice == null ? null : String(editBuf.compareAtPrice),
        status: editBuf.status,
        trackInventory: Boolean(editBuf.trackInventory),
        quantity: editBuf.trackInventory ? (editBuf.quantity == null || Number.isNaN(Number(editBuf.quantity)) ? null : Number(editBuf.quantity)) : null,
        seoTitle: editBuf.seoTitle ? String(editBuf.seoTitle) : null,
        seoDescription: editBuf.seoDescription ? String(editBuf.seoDescription) : null,
        expectedVersion: editingProduct.version,
        ...(editBuf.variants !== undefined && {
          variants: editBuf.variants
            .filter((variant) => variant.name?.trim() && variant.value?.trim())
            .map(({ id, ...variant }) => ({
              name: variant.name,
              value: variant.value,
            })),
        }),
      }),
    })
    setSaving(false)
    if (error || !data) {
      setSaveError(error || 'Could not save product')
      if (/changed elsewhere/i.test(error ?? '')) void load()
      return
    }
    setProducts(prev => prev.map((p) => p.id === editingProduct.id ? data : p))
    setEditingProduct(null)
    toast.success('Product updated')
  }

const uploadImage = async (productId: string, file: File) => {
  if (!storeId) return
  setUploading(true)
  try {
    const base64 = await compressImage(file)
    const { data, error } = await apiFetch<{ url: string }>('/api/v5/seltra/upload/product-image', {
      method: 'POST',
      body: JSON.stringify({ storeId, productId, imageBase64: base64, mimeType: 'image/jpeg' }),
    })
    if (error || !data?.url) { toast.error(error || 'Upload failed'); return }
    setProducts(prev => prev.map(p => p.id === productId
      ? { ...p, images: [{ url: data.url, isPrimary: true }] }
      : p
    ))
    setEditingProduct((current) => current?.id === productId
      ? { ...current, images: [{ url: data.url, isPrimary: true }] }
      : current
    )
    toast.success('Image updated')
  } catch {
    toast.error('Upload failed')
  } finally {
    setUploading(false)
  }
}

  const deleteProduct = async (id: string, name: string) => {
    if (!storeId || !confirm(`Delete "${name}"? This cannot be undone.`)) return
    const { error } = await apiFetch<{ success: boolean }>(`/api/v5/seltra/store/${encodeURIComponent(storeId)}/products/${encodeURIComponent(id)}`, { method: 'DELETE' })
    if (error) { toast.error(error); return }
    setProducts(prev => prev.filter(p => p.id !== id))
    toast.success('Product deleted')
  }

  const addProduct = async () => {
    if (!storeId || !newProduct.name || !newProduct.price) { toast.error('Name and price are required'); return }
    setSaving(true)
    const { data, error } = await apiFetch<ProductRecord>(`/api/v5/seltra/store/${encodeURIComponent(storeId)}/products`, {
      method: 'POST',
      body: JSON.stringify({ name: newProduct.name, price: newProduct.price, description: newProduct.description, category: newProduct.category, currency: 'GHS' }),
    })
    setSaving(false)
    if (error || !data) { toast.error(error || 'Could not add product'); return }
    setProducts(prev => [data, ...prev], 1)
    setNewProduct({ name: '', price: '', description: '', category: '' })
    setAdding(false)
    toast.success('Product added')
  }

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="mx-auto max-w-6xl px-4 py-5 sm:px-5">
        <div className="mb-6 flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <PageHeader title="Products" subtitle="Your product catalog. Edit anything yourself; your changes are kept when the agent updates the store." />
          <Button size="sm" className={dashActionClass('h-12 w-full justify-center rounded-xl lg:h-8 lg:w-auto')} onClick={() => setAdding(true)} disabled={!storeId}>
            Add product <Plus className="h-4 w-4" />
          </Button>
        </div>

        {adding && (
          <div className="mb-6 rounded-2xl border border-primary/30 bg-card/50 p-5">
            <h3 className="mb-4 text-sm font-semibold">New product</h3>
            <div className="grid gap-3 sm:grid-cols-2">
              {[
                { label: 'Name *', key: 'name', placeholder: 'Product name' },
                { label: 'Price (GHS) *', key: 'price', placeholder: '0.00' },
                { label: 'Category', key: 'category', placeholder: 'e.g. Skincare' },
                { label: 'Description', key: 'description', placeholder: 'Short product description' },
              ].map(({ label, key, placeholder }) => (
                <label key={key} className="grid gap-1.5 text-sm">{label}
                  <input value={newProduct[key as keyof typeof newProduct]}
                    onChange={e => setNewProduct(p => ({ ...p, [key]: e.target.value }))}
                    placeholder={placeholder}
                    className="rounded-xl border border-border bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-ring" />
                </label>
              ))}
            </div>
            <div className="mt-4 flex gap-2">
              <Button size="sm" className="rounded-full" onClick={() => void addProduct()} disabled={saving}>{saving ? 'Adding…' : 'Add product'}</Button>
              <Button size="sm" variant="outline" className="rounded-full" onClick={() => { setAdding(false); setNewProduct({ name: '', price: '', description: '', category: '' }) }}>Cancel</Button>
            </div>
          </div>
        )}

        <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-center">
          <input
            type="search"
            aria-label="Search products"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by name, SKU or category"
            className="h-10 w-full rounded-xl border border-border bg-background px-3 text-sm outline-none focus:ring-2 focus:ring-ring sm:max-w-xs"
          />
          <div role="group" aria-label="Filter by status" className="flex gap-1.5">
            {(['all', 'active', 'draft', 'archived'] as const).map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={statusFilter === value}
                onClick={() => { setStatusFilter(value); setPage(1) }}
                className={`h-10 rounded-xl border px-3 text-xs capitalize ${statusFilter === value ? 'border-primary bg-primary/10 text-primary' : 'border-border text-muted-foreground hover:text-foreground'}`}
              >{value}</button>
            ))}
          </div>
        </div>

        {loading ? (
          <div className="p-10 text-center text-sm text-muted-foreground">Loading products…</div>
        ) : products.length === 0 && (debouncedSearch || statusFilter !== 'all') ? (
          <DashPanel>
            <EmptyArtwork size="page" icon={DASH_ICONS.product} text="No products match your search or filter" />
          </DashPanel>
        ) : products.length === 0 ? (
          <DashPanel>
            <EmptyArtwork size="page" icon={DASH_ICONS.product} text="No products yet. Ask your agent to generate them" />
          </DashPanel>
        ) : (
          <>
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {products.map((product) => {
              const image = product.images?.find(i => i.isPrimary)?.url ?? product.images?.[0]?.url
              return (
                <div key={product.id} className="overflow-hidden rounded-2xl border border-border bg-card/40 flex flex-col">
                  <div className="relative aspect-[16/10] bg-card/60 overflow-hidden">
                    {image
                      ? <img src={image} alt={product.name} className="h-full w-full object-cover" />
                      : <div className="flex h-full w-full items-center justify-center text-muted-foreground/30">
                          <Package className="h-10 w-10" />
                        </div>
                    }
                  </div>

                  <div className="p-4 flex-1 flex flex-col gap-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h2 className="font-semibold text-sm leading-tight truncate">{product.name}</h2>
                        {product.description && <p className="line-clamp-2 text-xs text-muted-foreground">{product.description}</p>}
                        <div className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">{product.category ?? 'catalog'}</div>
                      </div>
                      <span className="font-mono text-xs text-primary flex-shrink-0">{money(product.price, product.currency ?? 'GHS')}</span>
                    </div>
                    <div className="flex flex-wrap gap-1.5 text-[10px]">
                      <span className={`rounded-full border px-2 py-0.5 ${product.status === 'active' || !product.status ? 'border-emerald-500/40 text-emerald-600' : 'border-border text-muted-foreground'}`}>
                        {product.status === 'draft' ? 'Draft - hidden' : product.status === 'archived' ? 'Archived - hidden' : 'Live on store'}
                      </span>
                      {product.source === 'ai_generated' && <span className="rounded-full border border-border px-2 py-0.5 text-muted-foreground">{product.manualFields?.length ? 'AI - edited by you' : 'AI generated'}</span>}
                      {product.trackInventory && <span className={`rounded-full border px-2 py-0.5 ${product.quantity === 0 ? 'border-destructive/50 text-destructive' : product.lowStock ? 'border-amber-500/50 text-amber-600' : 'border-border text-muted-foreground'}`}>{product.quantity === 0 ? 'Out of stock' : `${product.quantity ?? 0} in stock`}</span>}
                    </div>
                    <div className="flex gap-1.5 mt-auto pt-2">
                      <Button size="sm" variant="outline" className="rounded-full h-7 text-xs px-3 flex-1" onClick={() => startEdit(product)}>Edit</Button>
                      <Button size="sm" variant="ghost" className="rounded-full h-7 w-7 p-0 text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                        onClick={() => void deleteProduct(product.id, product.name)}>
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
          <PaginationControls page={page} total={total} pageSize={pageSize} onPage={setPage} />

          {editingProduct && (
            <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 px-4 py-5 backdrop-blur-sm">
              <div className="w-full max-w-3xl max-h-[calc(100vh-3rem)] overflow-y-auto rounded-3xl border border-border bg-card p-5 shadow-2xl">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <h2 className="text-lg font-semibold">Edit product</h2>
                    <p className="mt-1 text-sm text-muted-foreground">Update the product details and image in one modal.</p>
                  </div>
                  <button type="button" onClick={cancelEdit} className="rounded-xl p-2 text-muted-foreground hover:bg-muted hover:text-foreground">
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <div className="mt-6 grid gap-6 grid-cols-1 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,320px)]">
                  <div className="min-w-0 space-y-4">
                    <div className="overflow-hidden rounded-3xl border border-border bg-card/70">
                      {editingProduct.images?.[0]?.url ? (
                        <div className="relative aspect-[16/10] w-full overflow-hidden">
                          <img src={editingProduct.images[0].url} alt={editingProduct.name} className="h-full w-full object-cover" />
                        </div>
                      ) : (
                        <div className="flex aspect-[16/10] items-center justify-center bg-muted/10 text-muted-foreground">
                          No image yet
                        </div>
                      )}
                    </div>
                    <label className="grid gap-2 rounded-2xl border border-border bg-background/80 p-4 text-sm">
                      <span className="font-medium">Change image</span>
                      <input
                        type="file"
                        accept="image/*"
                        onChange={(e) => {
                          const file = e.target.files?.[0]
                          if (file && editingProduct) void uploadImage(editingProduct.id, file)
                          e.target.value = ''
                        }}
                        className="w-full min-w-0 text-sm"
                      />
                      {uploading && <span className="text-xs text-muted-foreground">Uploading image…</span>}
                    </label>
                  </div>

                  <div className="min-w-0 space-y-4">
                    <label className="grid gap-2 text-sm">
                      <span className="font-medium">Name</span>
                      <input
                        value={editBuf.name ?? ''}
                        onChange={(e) => setEditBuf((b) => ({ ...b, name: e.target.value }))}
                        className="h-11 w-full min-w-0 rounded-2xl border border-border bg-background px-4 text-sm outline-none focus:ring-2 focus:ring-ring"
                      />
                    </label>
                    <label className="grid gap-2 text-sm">
                      <span className="font-medium">Price (GHS)</span>
                      <input
                        type="number"
                        step="0.01"
                        value={editBuf.price ?? ''}
                        onChange={(e) => setEditBuf((b) => ({ ...b, price: e.target.value }))}
                        className="h-11 w-full min-w-0 rounded-2xl border border-border bg-background px-4 text-sm outline-none focus:ring-2 focus:ring-ring"
                      />
                    </label>
                    <label className="grid gap-2 text-sm">
                      <span className="font-medium">Category</span>
                      <input
                        value={editBuf.category ?? ''}
                        onChange={(e) => setEditBuf((b) => ({ ...b, category: e.target.value }))}
                        className="h-11 w-full min-w-0 rounded-2xl border border-border bg-background px-4 text-sm outline-none focus:ring-2 focus:ring-ring"
                      />
                    </label>
                    <label className="grid gap-2 text-sm">
                      <span className="font-medium">Description</span>
                      <textarea
                        rows={4}
                        value={editBuf.description ?? ''}
                        onChange={(e) => setEditBuf((b) => ({ ...b, description: e.target.value }))}
                        className="min-h-[9rem] w-full min-w-0 resize-none rounded-2xl border border-border bg-background px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-ring"
                      />
                    </label>
                  </div>
                </div>

                <div className="mt-6 grid gap-4 rounded-3xl border border-border bg-background/80 p-5 sm:grid-cols-2">
                  <label className="grid gap-2 text-sm">
                    <span className="font-medium">Status</span>
                    <select
                      value={editBuf.status ?? 'active'}
                      onChange={(e) => setEditBuf((b) => ({ ...b, status: e.target.value as ProductRecord['status'] }))}
                      className="h-11 rounded-2xl border border-border bg-background px-3 text-sm outline-none focus:ring-2 focus:ring-ring"
                    >
                      <option value="active">Active (visible on your store)</option>
                      <option value="draft">Draft (hidden)</option>
                      <option value="archived">Archived (hidden)</option>
                    </select>
                  </label>
                  <label className="grid gap-2 text-sm">
                    <span className="font-medium">SKU</span>
                    <input value={String(editBuf.sku ?? '')} onChange={(e) => setEditBuf((b) => ({ ...b, sku: e.target.value }))} className="h-11 rounded-2xl border border-border bg-background px-4 text-sm outline-none focus:ring-2 focus:ring-ring" />
                  </label>
                  <label className="grid gap-2 text-sm">
                    <span className="font-medium">Compare-at price (optional)</span>
                    <input type="number" step="0.01" min="0" value={editBuf.compareAtPrice ?? ''} onChange={(e) => setEditBuf((b) => ({ ...b, compareAtPrice: e.target.value }))} className="h-11 rounded-2xl border border-border bg-background px-4 text-sm outline-none focus:ring-2 focus:ring-ring" />
                  </label>
                  <div className="grid gap-2 text-sm">
                    <label className="flex items-center gap-2 font-medium">
                      <input type="checkbox" checked={Boolean(editBuf.trackInventory)} onChange={(e) => setEditBuf((b) => ({ ...b, trackInventory: e.target.checked, quantity: e.target.checked ? (b.quantity ?? 0) : null }))} />
                      Track inventory
                    </label>
                    <input
                      type="number" min="0" step="1" aria-label="Stock quantity" disabled={!editBuf.trackInventory}
                      value={editBuf.trackInventory ? (editBuf.quantity ?? '') : ''}
                      onChange={(e) => setEditBuf((b) => ({ ...b, quantity: e.target.value === '' ? null : Number(e.target.value) }))}
                      className="h-11 rounded-2xl border border-border bg-background px-4 text-sm outline-none focus:ring-2 focus:ring-ring disabled:opacity-50"
                    />
                  </div>
                  <label className="grid gap-2 text-sm sm:col-span-2">
                    <span className="font-medium">SEO title <span className="font-normal text-muted-foreground">({String(editBuf.seoTitle ?? '').length}/70)</span></span>
                    <input maxLength={70} value={String(editBuf.seoTitle ?? '')} onChange={(e) => setEditBuf((b) => ({ ...b, seoTitle: e.target.value }))} className="h-11 rounded-2xl border border-border bg-background px-4 text-sm outline-none focus:ring-2 focus:ring-ring" />
                  </label>
                  <label className="grid gap-2 text-sm sm:col-span-2">
                    <span className="font-medium">SEO description <span className="font-normal text-muted-foreground">({String(editBuf.seoDescription ?? '').length}/160)</span></span>
                    <textarea rows={2} maxLength={160} value={String(editBuf.seoDescription ?? '')} onChange={(e) => setEditBuf((b) => ({ ...b, seoDescription: e.target.value }))} className="resize-none rounded-2xl border border-border bg-background px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-ring" />
                  </label>
                </div>

                {saveError && <p role="alert" className="mt-4 rounded-2xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">{saveError}</p>}

                {editBuf.variants?.length ? (
                  <div className="mt-6 rounded-3xl border border-border bg-background/80 p-5">
                    <div className="mb-4">
                      <p className="text-sm font-semibold">Variants</p>
                      <p className="text-xs text-muted-foreground">Edit existing variant options only.</p>
                    </div>
                    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                      {editBuf.variants.map((variant, index) => (
                        <div key={`${variant.id ?? variant.name}-${index}`} className="grid gap-3">
                          <label className="grid gap-2 text-sm">
                            <span className="font-medium">Option</span>
                            <input
                              value={variant.name}
                              onChange={(e) => setEditBuf((buf) => ({
                                ...buf,
                                variants: (buf.variants ?? []).map((item, idx) => idx === index ? { ...item, name: e.target.value } : item),
                              }))}
                              className="h-11 rounded-2xl border border-border bg-background px-4 text-sm outline-none focus:ring-2 focus:ring-ring"
                            />
                          </label>
                          <label className="grid gap-2 text-sm">
                            <span className="font-medium">Value</span>
                            <input
                              value={variant.value}
                              onChange={(e) => setEditBuf((buf) => ({
                                ...buf,
                                variants: (buf.variants ?? []).map((item, idx) => idx === index ? { ...item, value: e.target.value } : item),
                              }))}
                              className="h-11 w-full rounded-2xl border border-border bg-background px-4 text-sm outline-none focus:ring-2 focus:ring-ring"
                            />
                          </label>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}

                <div className="mt-6 flex items-center justify-end gap-3">
                  <Button size="sm" variant="outline" className="rounded-full" onClick={cancelEdit}>Cancel</Button>
                  <Button size="sm" className="rounded-full" onClick={() => void saveEdit()} disabled={saving || uploading}>
                    {saving ? 'Saving…' : 'Save changes'}
                  </Button>
                </div>
              </div>
            </div>
          )}
          </>
        )}
      </div>
    </div>
  )
}

function CustomersTab({ activeStore, mode, onCreateStore }: { activeStore: StoreData | null; mode: string; onCreateStore?: () => void }) {
  const [page, setPage] = useState(1)
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [history, setHistory] = useState<MarketingHistoryRecord[]>([])
  const [historyTotal, setHistoryTotal] = useState(0)
  const [historyPage, setHistoryPage] = useState(1)
  const [templates, setTemplates] = useState<MarketingTemplateRecord[]>([])
  const [templatesTotal, setTemplatesTotal] = useState(0)
  const [templatesPage, setTemplatesPage] = useState(1)
  const [marketingView, setMarketingView] = useState<'customers' | 'history' | 'templates'>('customers')
  const [composeOpen, setComposeOpen] = useState(false)
  const [sendingMessage, setSendingMessage] = useState(false)
  const [customerSearch, setCustomerSearch] = useState('')
  const [compose, setCompose] = useState({
    channel: 'email' as 'email' | 'sms',
    audience: 'single' as 'single' | 'bulk',
    customerId: '',
    marketingOnly: true,
    subject: '',
    message: '',
    saveAsTemplate: false,
    templateName: '',
  })
  const pageSize = 8
  const historyPageSize = 8
  const templatesPageSize = 9
  const liveTick = useTabTick(storeIdOf(activeStore))

  const tenantKey = storeIdOf(activeStore)
  const { data: list, loading } = useTabData<Paginated<CustomerRecord>>(tenantKey ? tabPaths.customers(tenantKey, page) : null, liveTick)
  const customers = list?.data ?? []
  const total = list?.total ?? 0

  const loadMarketing = useCallback(async () => {
    const tenantId = storeIdOf(activeStore)
    if (!tenantId || mode !== 'marketing') return
    const [h, t] = await Promise.all([
      apiFetch<Paginated<MarketingHistoryRecord>>(`/api/v5/marketing/history?tenantId=${encodeURIComponent(tenantId)}&page=${historyPage}&perPage=${historyPageSize}`),
      apiFetch<Paginated<MarketingTemplateRecord>>(`/api/v5/marketing/templates?tenantId=${encodeURIComponent(tenantId)}&page=${templatesPage}&perPage=${templatesPageSize}`),
    ])
    if (h.error) toast.error(h.error)
    if (t.error) toast.error(t.error)
    setHistory(h.data?.data ?? [])
    setHistoryTotal(h.data?.total ?? 0)
    setTemplates(t.data?.data ?? [])
    setTemplatesTotal(t.data?.total ?? 0)
  }, [activeStore, mode, historyPage, templatesPage])

  useEffect(() => { void loadMarketing() }, [loadMarketing])
  useEffect(() => { setPage(1); setHistoryPage(1); setTemplatesPage(1); setSelectedIds([]) }, [activeStore, mode])

  const totalRevenue = customers.reduce((s, c) => s + Number(c.totalSpent || 0), 0)
  const currency = customers[0]?.currency || 'GHS'
  const selectedCustomers = customers.filter((customer) => selectedIds.includes(customer.id))
  const selectedCount = selectedCustomers.length
  const searchableCustomers = useMemo(() => {
    const q = customerSearch.trim().toLowerCase()
    if (!q) return customers
    return customers.filter((customer) =>
      [customer.name, customer.email, customer.phone].filter(Boolean).some((value) => String(value).toLowerCase().includes(q)),
    )
  }, [customers, customerSearch])

  const openCompose = (patch: Partial<typeof compose> = {}) => {
    const firstSelected = selectedCustomers[0]
    setCompose((current) => ({
      ...current,
      customerId: firstSelected?.id || current.customerId || customers[0]?.id || '',
      audience: selectedCount > 1 ? 'bulk' : 'single',
      ...patch,
    }))
    setComposeOpen(true)
  }

  const useTemplate = (template: Pick<MarketingTemplateRecord, 'channel' | 'subject' | 'message' | 'name'>) => {
    openCompose({
      channel: template.channel,
      subject: template.subject || '',
      message: template.message,
      templateName: template.name,
      saveAsTemplate: false,
    })
  }

  const sendMarketingMessage = async () => {
    const tenantId = storeIdOf(activeStore)
    if (!tenantId || sendingMessage) return
    if (compose.channel === 'email' && !compose.subject.trim()) { toast.error('Email subject is required'); return }
    if (!compose.message.trim()) { toast.error('Message is required'); return }
    setSendingMessage(true)
    const selectedCustomer = selectedCustomers[0]
    const { error } = await apiFetch('/api/v5/marketing/send', {
      method: 'POST',
      body: JSON.stringify({
        tenantId,
        channel: compose.channel,
        audience: compose.audience,
        customerId: compose.audience === 'single' ? (compose.customerId || selectedCustomer?.id) : undefined,
        marketingOnly: compose.marketingOnly,
        subject: compose.subject,
        message: compose.message,
        saveAsTemplate: compose.saveAsTemplate,
        templateName: compose.templateName,
      }),
    })
    setSendingMessage(false)
    if (error) { toast.error(error); return }
    setComposeOpen(false)
    setMarketingView('history')
    toast.success('Message sent')
    void loadMarketing()
  }

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="mx-auto max-w-6xl px-4 py-5 sm:px-5">
        <div className="mb-5 flex flex-col gap-4 lg:flex-row lg:flex-wrap lg:items-start lg:justify-between">
          <PageHeader
            title={mode === 'marketing' ? 'Marketing' : 'Customers'}
            subtitle={mode === 'marketing' ? 'Email and SMS-ready customer contacts for transactional and marketing work.' : 'Know who bought, what they paid, and when they last ordered.'}
          />
          {mode === 'marketing' && (
            <div className="flex w-full flex-col gap-2 lg:w-auto lg:flex-row lg:flex-wrap">
              {selectedCount > 0 && <Button variant="outline" className="rounded-xl" onClick={() => openCompose({ audience: selectedCount > 1 ? 'bulk' : 'single' })}><Mail className="h-4 w-4" /> Message selected</Button>}
              <Button className={dashActionClass('h-12 w-full justify-center rounded-xl text-[15px] lg:h-8 lg:w-auto')} disabled={!activeStore} onClick={() => openCompose({ audience: 'bulk' })}>New message <Plus className="h-4 w-4" /></Button>
            </div>
          )}
        </div>
        <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
          {mode === 'marketing' ? (
            <>
              <MetricCard label="paid revenue" value={money(totalRevenue, currency)} />
              <MetricCard label="customers" value={String(total || customers.length)} />
              <MetricCard label="email contacts" value={String(customers.filter((c) => c.email).length)} />
              <MetricCard label="phone contacts" value={String(customers.filter((c) => c.phone).length)} />
            </>
          ) : (
            <>
              <MetricCard label="revenue" value={money(totalRevenue, currency)} delta="0%" />
              <MetricCard label="customers" value={String(total || customers.length)} delta="0%" />
              <MetricCard label="email contacts" value={String(customers.filter((c) => c.email).length)} />
              <MetricCard label="phone contacts" value={String(customers.filter((c) => c.phone).length)} />
            </>
          )}
        </div>
        {mode === 'marketing' && (
          <div className="mb-4 flex w-full justify-center lg:inline-flex lg:w-auto">
          <div className="inline-flex rounded-full border border-[#3a3a38] bg-[#21211f] p-1">
            {(['customers', 'history', 'templates'] as const).map((view) => (
              <button key={view} type="button" onClick={() => setMarketingView(view)} className={cn('rounded-full px-4 py-1.5 text-sm capitalize', marketingView === view ? 'bg-[#2c2e2c] text-white' : 'text-white/55')}>{view}</button>
            ))}
          </div>
          </div>
        )}
        {mode === 'marketing' && marketingView === 'history' ? (
          <DashPanel>
            <TableFrame>
            {history.length === 0 ? (
              <>
                <div className="lg:hidden"><GridHeader cols="grid-cols-4" items={['#', 'Customer', 'Total', 'Status']} /></div>
                <div className="hidden lg:block"><GridHeader cols="grid-cols-[.65fr_.9fr_1.35fr_1fr_.65fr_1fr]" items={['channel', 'audience', 'message', 'sent', 'status', 'action']} /></div>
                <EmptyArtwork icon={DASH_ICONS.store} text={activeStore ? 'Sent campaigns and transactional messages will appear here.' : 'Select or create a store first.'} action={!activeStore && onCreateStore ? <CreateStoreButton onClick={onCreateStore} /> : undefined} />
              </>
            ) : (
              <>
            <div className="divide-y divide-border lg:hidden">
              {history.map((item) => (
                <div key={item.id} className="px-4 py-4 text-sm">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="truncate font-medium">{item.subject || (item.audience === 'bulk' ? `Bulk - ${item.recipientCount ?? 0} recipients` : item.customerName || 'Single customer')}</div>
                      <div className="mt-1 line-clamp-2 text-muted-foreground">{item.message}</div>
                    </div>
                    <StatusBadge status={item.channel} />
                  </div>
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                    <span>{new Date(item.createdAt).toLocaleDateString()}</span>
                    <StatusBadge status={item.status || (item.failed ? 'partial' : 'sent')} />
                  </div>
                  <Button size="sm" variant="outline" className="mt-3 h-8 rounded-full px-3" onClick={() => useTemplate({ channel: item.channel, subject: item.subject, message: item.message || '', name: item.subject || 'Previous message' })}>Use as template</Button>
                </div>
              ))}
            </div>
            <div className="hidden overflow-x-auto lg:block">
            <div className="min-w-[720px]">
            <GridHeader cols="grid-cols-[.65fr_.9fr_1.35fr_1fr_.65fr_1fr]" items={['channel', 'audience', 'message', 'sent', 'status', 'action']} />
              <div className="divide-y divide-border">
                {history.map((item) => (
                  <div key={item.id} className="grid grid-cols-[.65fr_.9fr_1.35fr_1fr_.65fr_1fr] gap-3 px-4 py-4 text-sm md:px-5 [&>*]:min-w-0">
                    <StatusBadge status={item.channel} />
                    <div>{item.audience === 'bulk' ? `Bulk - ${item.recipientCount ?? 0} recipients` : item.customerName || 'Single customer'}</div>
                    <div className="min-w-0">
                      {item.subject && <div className="truncate font-medium">{item.subject}</div>}
                      <div className="truncate text-muted-foreground">{item.message}</div>
                    </div>
                    <div className="text-muted-foreground">{new Date(item.createdAt).toLocaleString()}</div>
                    <StatusBadge status={item.status || (item.failed ? 'partial' : 'sent')} />
                    <Button size="sm" variant="outline" className="h-8 rounded-full px-3" onClick={() => useTemplate({ channel: item.channel, subject: item.subject, message: item.message || '', name: item.subject || 'Previous message' })}>Use as template</Button>
                  </div>
                ))}
              </div>
            </div>
            </div>
              </>
            )}
            </TableFrame>
            <PaginationControls page={historyPage} total={historyTotal} pageSize={historyPageSize} onPage={setHistoryPage} />
          </DashPanel>
        ) : mode === 'marketing' && marketingView === 'templates' ? (
          <DashPanel>
            {templates.length === 0 ? (
              <EmptyArtwork size="page" icon="/assets/brand/mark.png" text="Saved templates will appear here" />
            ) : (
            <div className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-3">
            {templates.map((template) => (
              <button key={template.id} type="button" onClick={() => useTemplate(template)} className="rounded-2xl border border-border bg-card/40 p-4 text-left transition hover:border-primary/50">
                <div className="flex items-center justify-between gap-3">
                  <h2 className="truncate text-sm font-semibold">{template.name}</h2>
                  <StatusBadge status={template.channel} />
                </div>
                {template.subject && <p className="mt-3 truncate text-sm">{template.subject}</p>}
                <p className="mt-1 line-clamp-3 text-xs text-muted-foreground">{template.message}</p>
              </button>
            ))}
            </div>
            )}
            <PaginationControls page={templatesPage} total={templatesTotal} pageSize={templatesPageSize} onPage={setTemplatesPage} />
          </DashPanel>
        ) : (
        <DashPanel>
          <TableFrame>
          <div className="hidden md:block">
            <GridHeader cols={mode === 'marketing' ? "grid-cols-[.25fr_1.35fr_.7fr_.7fr_.8fr_1fr]" : "grid-cols-[1.4fr_.7fr_.7fr_.8fr_1fr]"} items={mode === 'marketing' ? ['', 'customer', 'spent', 'orders', 'last bought', 'contact'] : ['customer', 'spent', 'orders', 'last bought', 'contact']} />
          </div>
          {loading ? <EmptyRows text="Loading customers…" /> : customers.length === 0 ? (
            <EmptyArtwork icon={DASH_ICONS.store} text={activeStore ? 'Checkout customers will appear here after their first order.' : 'Select or create a store first.'} action={!activeStore && onCreateStore ? <CreateStoreButton onClick={onCreateStore} /> : undefined} />
          ) : (
            <div className="divide-y divide-border">
              {customers.map((customer) => {
                const place = [customer.city, customer.country].filter(Boolean).join(', ') || customer.address || 'No location yet'
                return (
                <div key={customer.id} className={cn('px-4 py-4 text-sm md:grid md:items-center md:gap-3 md:px-5 md:[&>*]:min-w-0', mode === 'marketing' ? 'md:grid-cols-[.25fr_1.35fr_.7fr_.7fr_.8fr_1fr]' : 'md:grid-cols-[1.4fr_.7fr_.7fr_.8fr_1fr]')}>
                  <div className="md:hidden">
                    <div className="flex items-start gap-3">
                      {mode === 'marketing' && (
                        <input
                          type="checkbox"
                          checked={selectedIds.includes(customer.id)}
                          onChange={(e) => setSelectedIds((current) => e.target.checked ? [...current, customer.id] : current.filter((id) => id !== customer.id))}
                          className="mt-1 h-4 w-4 shrink-0 accent-primary"
                          aria-label={`Select ${customer.name || customer.email}`}
                        />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-medium">{customer.name || customer.email}</div>
                        <div className="truncate font-mono text-[11px] text-muted-foreground">{customer.email}</div>
                        <div className="mt-0.5 text-xs text-muted-foreground">{place}</div>
                      </div>
                      <div className="shrink-0 font-semibold">{money(customer.totalSpent, customer.currency)}</div>
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                      <span className="rounded-full border border-border px-2.5 py-1 font-mono text-[10px]">{customer.orderCount} {customer.isRecurring ? 'repeat' : 'new'}</span>
                      <span>{customer.lastOrderAt ? new Date(customer.lastOrderAt).toLocaleDateString() : 'Never'}</span>
                      <span className="min-w-0 truncate">{customer.phone || 'No phone'}</span>
                      <span className={customer.marketingOptIn ? 'text-primary' : ''}>{customer.marketingOptIn ? 'marketing ok' : 'transactional only'}</span>
                    </div>
                  </div>
                  {mode === 'marketing' && (
                    <input
                      type="checkbox"
                      checked={selectedIds.includes(customer.id)}
                      onChange={(e) => setSelectedIds((current) => e.target.checked ? [...current, customer.id] : current.filter((id) => id !== customer.id))}
                      className="mt-1 hidden h-4 w-4 accent-primary md:block"
                      aria-label={`Select ${customer.name || customer.email}`}
                    />
                  )}
                  <div className="hidden min-w-0 md:block">
                    <div className="truncate font-medium">{customer.name || customer.email}</div>
                    <div className="truncate font-mono text-[11px] text-muted-foreground">{customer.email}</div>
                    <div className="mt-0.5 text-xs text-muted-foreground">{place}</div>
                  </div>
                  <div className="hidden font-semibold md:block">{money(customer.totalSpent, customer.currency)}</div>
                  <div className="hidden md:block"><span className="rounded-full border border-border px-2.5 py-1 font-mono text-[10px] text-muted-foreground">{customer.orderCount} {customer.isRecurring ? 'repeat' : 'new'}</span></div>
                  <div className="hidden text-muted-foreground md:block">{customer.lastOrderAt ? new Date(customer.lastOrderAt).toLocaleDateString() : 'Never'}</div>
                  <div className="hidden min-w-0 text-xs text-muted-foreground md:block">
                    <div className="truncate">{customer.phone || 'No phone'}</div>
                    <div className={customer.marketingOptIn ? 'text-primary' : ''}>{customer.marketingOptIn ? 'marketing ok' : 'transactional only'}</div>
                  </div>
                </div>
                )
              })}
            </div>
          )}
          </TableFrame>
          <PaginationControls page={page} total={total} pageSize={pageSize} onPage={setPage} />
        </DashPanel>
        )}
        {composeOpen && (
          <div className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-black/60 p-4 backdrop-blur-sm">
            <div className="w-full max-w-2xl rounded-2xl border border-border bg-card p-5 shadow-2xl">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h2 className="text-lg font-semibold">New message</h2>
                  <p className="mt-1 text-sm text-muted-foreground">Compose an email or SMS for one customer or a bulk audience.</p>
                </div>
                <button type="button" onClick={() => setComposeOpen(false)} className="rounded-xl p-1 text-muted-foreground hover:bg-muted hover:text-foreground max-lg:p-2.5"><X className="h-4 w-4" /></button>
              </div>
              <div className="mt-5 grid gap-3 sm:grid-cols-2">
                <label className="grid gap-1.5 text-sm">Channel
                  <select value={compose.channel} onChange={(e) => setCompose((current) => ({ ...current, channel: e.target.value as 'email' | 'sms' }))} className="h-10 rounded-xl border border-border bg-background px-3 text-sm outline-none focus:ring-2 focus:ring-ring">
                    <option value="email">Email</option>
                    <option value="sms">SMS</option>
                  </select>
                </label>
                <label className="grid gap-1.5 text-sm">Audience
                  <select value={compose.audience} onChange={(e) => setCompose((current) => ({ ...current, audience: e.target.value as 'single' | 'bulk' }))} className="h-10 rounded-xl border border-border bg-background px-3 text-sm outline-none focus:ring-2 focus:ring-ring">
                    <option value="single">Single customer</option>
                    <option value="bulk">Bulk</option>
                  </select>
                </label>
                {compose.audience === 'single' ? (
                  <label className="grid gap-1.5 text-sm sm:col-span-2">Customer
                    <input value={customerSearch} onChange={(e) => setCustomerSearch(e.target.value)} placeholder="Search by name, email, or phone" className="h-10 rounded-xl border border-border bg-background px-3 text-sm outline-none focus:ring-2 focus:ring-ring" />
                    <select value={compose.customerId} onChange={(e) => setCompose((current) => ({ ...current, customerId: e.target.value }))} className="h-10 rounded-xl border border-border bg-background px-3 text-sm outline-none focus:ring-2 focus:ring-ring">
                      {searchableCustomers.map((customer) => <option key={customer.id} value={customer.id}>{customer.name || customer.email}</option>)}
                    </select>
                    {searchableCustomers.length === 0 && <span className="text-xs text-muted-foreground">No matching customers on this page.</span>}
                  </label>
                ) : (
                  <label className="flex items-center gap-2 text-sm sm:col-span-2">
                    <input type="checkbox" checked={compose.marketingOnly} onChange={(e) => setCompose((current) => ({ ...current, marketingOnly: e.target.checked }))} className="h-4 w-4 accent-primary" />
                    Send only to marketing opt-in contacts
                  </label>
                )}
                {compose.channel === 'email' && (
                  <label className="grid gap-1.5 text-sm sm:col-span-2">Subject
                    <input value={compose.subject} onChange={(e) => setCompose((current) => ({ ...current, subject: e.target.value }))} className="h-10 rounded-xl border border-border bg-background px-3 text-sm outline-none focus:ring-2 focus:ring-ring" />
                  </label>
                )}
                <label className="grid gap-1.5 text-sm sm:col-span-2">Message
                  <textarea value={compose.message} onChange={(e) => setCompose((current) => ({ ...current, message: e.target.value }))} rows={6} className="resize-none rounded-xl border border-border bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-ring" />
                </label>
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={compose.saveAsTemplate} onChange={(e) => setCompose((current) => ({ ...current, saveAsTemplate: e.target.checked }))} className="h-4 w-4 accent-primary" />
                  Save as template
                </label>
                {compose.saveAsTemplate && (
                  <input value={compose.templateName} onChange={(e) => setCompose((current) => ({ ...current, templateName: e.target.value }))} placeholder="Template name" className="h-10 rounded-xl border border-border bg-background px-3 text-sm outline-none focus:ring-2 focus:ring-ring" />
                )}
              </div>
              <Button onClick={() => void sendMarketingMessage()} disabled={sendingMessage || !activeStore} className="mt-5 w-full rounded-full">{sendingMessage ? 'Sending...' : 'Send message'}</Button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

type SiteVisits = { configured?: boolean; unavailable?: boolean; total?: number; daily?: Array<{ date: string; visits: number }>; sources?: Array<{ name: string; visits: number }>; pages?: Array<{ path: string; visits: number }> }

function AnalyticsTab({ activeStore }: { activeStore: StoreData | null }) {
  const [range, setRange] = useState<InsightsRange>('30d')
  const tenantId = storeIdOf(activeStore)
  const liveTick = useTabTick(tenantId)
  const { data: overview } = useTabData<InsightsOverview>(insightsPath(tenantId, range), liveTick)
  const visitDays = range === '7d' ? 7 : range === '30d' ? 30 : 90 // visit history is kept for 90 days
  const { data: visits } = useTabData<SiteVisits>(tenantId ? tabPaths.visits(tenantId, visitDays) : null, liveTick)
  const series = useMemo(() => seriesPoints(overview), [overview])
  const visitCount = visits && !visits.unavailable && visits.configured !== false ? Number(visits.total ?? 0) : null
  const paidOrders = overview?.orders.paid ?? 0
  // Real conversion only: paid orders out of real visits. No visits recorded means no number, never a guess.
  const conversion = visitCount && visitCount >= paidOrders && range !== '12m' ? Math.min(100, Math.round((paidOrders / visitCount) * 1000) / 10) : null
  const topMax = Math.max(1, ...(overview?.topProducts ?? []).map((p) => p.revenue))
  const RANGES: Array<[InsightsRange, string]> = [['7d', '7 Days'], ['30d', '30 Days'], ['90d', '90 Days'], ['12m', '12 Months']]

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="mx-auto max-w-6xl px-4 py-5 sm:px-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <PageHeader title="Analytics" subtitle="Revenue, customer, catalog, and conversion signals." />
          <div className="flex flex-wrap items-center gap-1.5">
            {RANGES.map(([id, label]) => (
              <button key={id} type="button" onClick={() => setRange(id)} className={cn('rounded-md px-2.5 py-1 text-[13px]', range === id ? 'bg-[#1f8f4a] text-white' : 'text-white/55 hover:text-white')}>{label}</button>
            ))}
          </div>
        </div>
        <div className="mt-4 grid grid-cols-2 gap-2.5 lg:grid-cols-4">
          <MetricCard label="paid revenue" value={money(overview?.revenue.period ?? 0)} change={overview ? overview.revenue.changePct : undefined} hint={overview ? `${money(overview.revenue.gross)} paid by customers` : undefined} fresh={(overview?.revenue.period ?? 0) > 0} />
          <MetricCard label="paid orders" value={String(paidOrders)} change={overview ? overview.orders.changePct : undefined} hint={overview ? `${money(overview.orders.averageValue)} average` : undefined} fresh={paidOrders > 0} />
          <MetricCard label="store visits" value={visitCount === null ? '—' : String(visitCount)} hint={visitCount === null ? 'visit tracking not available yet' : range === '12m' ? 'last 90 days' : undefined} />
          <MetricCard label="catalog items" value={String(overview?.productCount ?? 0)} hint={overview ? `${overview.customers.total} customers` : undefined} />
        </div>
        <DashPanel className="mt-5">
          <div className="px-4 pt-3.5"><h2 className="text-[15px] font-semibold text-white">Revenue</h2></div>
          <RevenueChart series={series} />
          {overview && overview.revenue.period === 0 && <p className="px-4 pb-4 text-[13px] text-white/45">No paid orders in this period yet.</p>}
        </DashPanel>
        <div className="mt-3 grid gap-3 lg:grid-cols-2">
          <DashPanel className="px-5 py-4">
            <h2 className="text-[13px] font-semibold text-white">Top products</h2>
            {(overview?.topProducts.length ?? 0) === 0 ? <p className="mt-3 text-[13px] text-white/45">Best sellers show here after your first sales.</p> : (
              <div className="mt-3 space-y-2.5">
                {overview!.topProducts.map((product) => (
                  <div key={product.name}>
                    <div className="flex items-center justify-between gap-3 text-[13px]"><span className="truncate text-white/85">{product.name}</span><span className="shrink-0 text-white/60">{product.units} sold · {money(product.revenue)}</span></div>
                    <div className="mt-1 h-1 rounded-full bg-white/10"><div className="h-full rounded-full bg-[#3ddc84]" style={{ width: `${Math.max(4, (product.revenue / topMax) * 100)}%` }} /></div>
                  </div>
                ))}
              </div>
            )}
          </DashPanel>
          <DashPanel className="px-5 py-4">
            <h2 className="text-[13px] font-semibold text-white">Checkout conversion</h2>
            <div className="mt-3 flex items-center gap-3">
              <div className="h-[3px] min-w-0 flex-1 rounded-full bg-white/15"><div className="h-full rounded-full bg-white/70" style={{ width: `${conversion ?? 0}%` }} /></div>
              <span className="shrink-0 text-sm text-white/80">{conversion === null ? '—' : `${conversion}%`}</span>
            </div>
            <p className="mt-3 text-xs text-white/40">{conversion === null ? (visitCount ? `Only ${visitCount} visit${visitCount === 1 ? '' : 's'} recorded for ${paidOrders} paid order${paidOrders === 1 ? '' : 's'}, too few for a reliable rate yet.` : 'Needs recorded store visits. It shows once customers start visiting your store.') : `${paidOrders} paid order${paidOrders === 1 ? '' : 's'} from ${visitCount} visit${visitCount === 1 ? '' : 's'}.`}</p>
            {overview && Object.keys(overview.orders.byStatus).length > 0 && (
              <div className="mt-4 flex flex-wrap gap-1.5">
                {Object.entries(overview.orders.byStatus).map(([status, count]) => <span key={status} className={`rounded-full border px-2.5 py-1 font-mono text-[10px] ${statusClass(status)}`}>{status} · {count}</span>)}
              </div>
            )}
          </DashPanel>
        </div>
      </div>
    </div>
  )
}

type SettingsSection = 'general' | 'account' | 'billing' | 'workflow' | 'agent' | 'advanced' | 'domain' | 'analytics' | 'privacy' | 'danger' | 'help'
type AppearancePrefs = {
  theme: 'system' | 'light' | 'dark'
  font: string
  textSize: 'Small' | 'Medium' | 'Large'
  width: 'Narrow' | 'Medium' | 'Wide'
  motion: 'System' | 'Reduced'
  language: string
  zoom: string
  responseAlerts: boolean
  mentionAlerts: boolean
  commentAlerts: boolean
  shareAlerts: boolean
}

const DEFAULT_APPEARANCE: AppearancePrefs = {
  theme: 'dark',
  font: 'Inter',
  textSize: 'Medium',
  width: 'Narrow',
  motion: 'System',
  language: 'English',
  zoom: '100',
  responseAlerts: false,
  mentionAlerts: true,
  commentAlerts: true,
  shareAlerts: true,
}

function chatFontFamily(font: string) {
  if (font === 'System') return 'system-ui, sans-serif'
  if (font === 'Poppins') return 'var(--font-menu), Poppins, sans-serif'
  if (font === 'Inter') return 'Inter, Arial, sans-serif'
  return 'var(--font-geist-sans), system-ui, sans-serif'
}

function assistantLanguage() {
  const language = document.documentElement.lang
  return language === 'fr' ? 'French' : language === 'ar' ? 'Arabic' : 'English'
}

type DashboardPreferences = {
  appearance?: Partial<AppearancePrefs>
  workLabel?: string
  notifyChat?: boolean
  privacy?: { allowAiTraining?: boolean }
}
function sanitizePrivacyPreferences(input: unknown): NonNullable<DashboardPreferences['privacy']> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {}
  const allowAiTraining = (input as Record<string, unknown>).allowAiTraining
  return typeof allowAiTraining === 'boolean' ? { allowAiTraining } : {}
}
type SessionInfo = {
  id: string
  createdAt: string
  updatedAt: string
  expiresAt: string
  current: boolean
  userAgent: string | null
  location: string | null
}
function dashboardPreferencesKey(userId?: string) {
  return userId ? `seltra:dashboard-preferences:${userId}` : 'seltra:dashboard-preferences'
}
function workspaceDraftKey(userId?: string) {
  return userId ? `seltra:workspace-settings-draft:${userId}` : 'seltra:workspace-settings-draft'
}
function sanitizeAppearancePreferences(input: unknown): Partial<AppearancePrefs> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {}
  const source = input as Record<string, unknown>
  const values: Partial<Record<keyof AppearancePrefs, readonly string[]>> = {
    theme: ['system', 'light', 'dark'],
    font: ['Poppins', 'Inter', 'System'],
    textSize: ['Small', 'Medium', 'Large'],
    width: ['Narrow', 'Medium', 'Wide'],
    motion: ['System', 'Reduced'],
    language: ['English', 'French', 'Arabic'],
    zoom: ['90', '100', '110', '125'],
  }
  const result: Partial<AppearancePrefs> = {}
  for (const [key, choices] of Object.entries(values) as Array<[keyof AppearancePrefs, readonly string[]]>) {
    const value = source[key]
    if (choices && typeof value === 'string' && choices.includes(value)) {
      Object.assign(result, { [key]: value })
    }
  }
  for (const key of ['responseAlerts', 'mentionAlerts', 'commentAlerts', 'shareAlerts'] as const) {
    if (typeof source[key] === 'boolean') Object.assign(result, { [key]: source[key] })
  }
  return result
}

const SETTINGS_NAV: { id: SettingsSection; label: string; icon: typeof Settings }[] = [
  { id: 'general', label: 'General', icon: Settings },
  { id: 'account', label: 'Account', icon: UserRound },
  { id: 'billing', label: 'Billing', icon: CreditCard },
  { id: 'workflow', label: 'Workflow', icon: Workflow },
  { id: 'agent', label: 'Build & Agent', icon: ShieldCheck },
  { id: 'advanced', label: 'Advanced', icon: Wrench },
  { id: 'domain', label: 'Domain', icon: Globe2 },
  { id: 'analytics', label: 'Analytics', icon: BarChart3 },
  { id: 'privacy', label: 'Privacy', icon: Shield },
  { id: 'danger', label: 'Danger zone', icon: AlertTriangle },
  { id: 'help', label: 'Help', icon: HelpCircle },
]

/** Lets another tab open Settings on a given section (read once, then cleared). */
const SETTINGS_SECTION_KEY = 'seltra:open-settings-section'
function takeRequestedSettingsSection(fallback: SettingsSection): SettingsSection {
  try {
    const wanted = sessionStorage.getItem(SETTINGS_SECTION_KEY)
    // Not removed here (React may run this twice in development); the settings screen clears it shortly after opening.
    if (wanted) return wanted as SettingsSection
  } catch { /* storage unavailable */ }
  return fallback
}

function sectionForMode(mode: 'account' | 'billing' | 'domains' | 'help' | 'agent' | 'advanced' | 'site-analytics' | 'settings' | 'danger'): SettingsSection {
  if (mode === 'danger') return 'danger'
  if (mode === 'settings') return 'general'
  if (mode === 'site-analytics') return 'analytics'
  if (mode === 'billing') return 'billing'
  if (mode === 'domains') return 'domain'
  if (mode === 'help') return 'help'
  if (mode === 'agent' || mode === 'advanced') return mode
  return 'account'
}

function currentDevice() {
  if (typeof navigator === 'undefined') return { os: 'This device', browser: 'Browser' }
  const ua = navigator.userAgent
  const os = /Windows/i.test(ua) ? 'Windows PC' : /Mac OS/i.test(ua) ? 'Mac' : /Android/i.test(ua) ? 'Android' : /iPhone|iPad/i.test(ua) ? 'iPhone' : 'This device'
  const browser = /Edg\//i.test(ua) ? 'Edge' : /Chrome\//i.test(ua) ? 'Chrome' : /Safari\//i.test(ua) ? 'Safari' : /Firefox\//i.test(ua) ? 'Firefox' : 'Browser'
  return { os, browser }
}

function sessionDeviceParts(userAgent: string | null) {
  const os = !userAgent ? 'Unknown device'
    : /Windows/i.test(userAgent) ? 'Windows PC'
      : /Mac OS/i.test(userAgent) ? 'Mac'
        : /Android/i.test(userAgent) ? 'Android'
          : /iPhone|iPad/i.test(userAgent) ? 'iPhone'
            : /Linux/i.test(userAgent) ? 'Linux'
              : 'Unknown device'
  const browser = !userAgent ? 'Browser'
    : /Edg\//i.test(userAgent) ? 'Edge'
      : /Chrome\//i.test(userAgent) ? 'Chrome'
        : /Safari\//i.test(userAgent) ? 'Safari'
          : /Firefox\//i.test(userAgent) ? 'Firefox'
            : 'Browser'
  return { os, browser, mobile: /Android|iPhone|iPad/i.test(userAgent ?? '') }
}

function sessionDeviceLabel(userAgent: string | null) {
  const { os, browser } = sessionDeviceParts(userAgent)
  return `${os} · ${browser}`
}

type StoreConnector = { id: string; name: string; type: string; scope?: string }

function normalizeConnectorName(value: string) {
  const normalized = value.trim().toLowerCase()
  if (normalized === 'moolre') return 'Moolre'
  if (normalized === 'paystack') return 'Paystack'
  if (normalized === 'neon') return 'Neon'
  if (normalized === 'supabase') return 'Supabase'
  return value.trim().replace(/\b\w/g, (letter) => letter.toUpperCase())
}

function connectorType(name: string, type?: string) {
  if (type?.trim()) return type.trim()
  if (/payment|moolre|paystack/i.test(name)) return 'Payment'
  if (/database|neon|supabase|postgres/i.test(name)) return 'Database'
  return 'Integration'
}

function storeConnectors(store: StoreData | null): StoreConnector[] {
  if (!store) return []
  const connectors = new Map<string, StoreConnector>()
  const add = (value: unknown, scope?: string, fallbackType?: string) => {
    const data = value && typeof value === 'object' && !Array.isArray(value)
      ? value as Record<string, unknown>
      : null
    const rawName = typeof value === 'string'
      ? value
      : [data?.provider, data?.name, data?.integration, data?.id].find((item): item is string => typeof item === 'string')
    if (!rawName?.trim()) return
    const name = normalizeConnectorName(rawName)
    if (!name) return
    const key = name.toLowerCase().replace(/[^a-z0-9]+/g, '-')
    const id = scope ? `app:${scope}:${key}` : `store:${key}`
    connectors.set(id, {
      id,
      name,
      type: connectorType(name, typeof data?.type === 'string' ? data.type : fallbackType),
      ...(scope ? { scope } : {}),
    })
  }
  const addDeclarations = (value: unknown, scope: string) => {
    if (typeof value === 'string') {
      add(value, scope)
      return
    }
    if (Array.isArray(value)) {
      value.forEach((item) => add(item, scope))
      return
    }
    if (value && typeof value === 'object') {
      for (const [name, declaration] of Object.entries(value as Record<string, unknown>)) {
        if (declaration === true) add(name, scope)
        else if (typeof declaration === 'string') add({ name, type: declaration }, scope)
        else if (declaration && typeof declaration === 'object') add({ name, ...(declaration as Record<string, unknown>) }, scope)
      }
    }
  }

  for (const provider of store.paymentProviders ?? []) add(provider.provider, undefined, 'Payment')
  for (const app of store.apps ?? []) {
    const scope = String(app.coreAppId)
    for (const source of [app.blueprint]) {
      if (!source || typeof source !== 'object') continue
      const record = source as Record<string, unknown>
      for (const key of ['integrations', 'connectors', 'connectedServices', 'paymentProviders']) {
        addDeclarations(record[key], scope)
      }
      const techStack = record.recommendedTechStack && typeof record.recommendedTechStack === 'object'
        ? record.recommendedTechStack as Record<string, unknown>
        : null
      for (const database of [record.databaseProvider, record.database, techStack?.databaseProvider, techStack?.database]) {
        if (typeof database === 'string') add(database, scope, 'Database')
        else if (database && typeof database === 'object') add(database, scope, 'Database')
      }
    }
  }
  // Seltra project services: shown only for what each app's capability manifest actually requires.
  for (const app of store.apps ?? []) {
    const scope = String(app.coreAppId)
    const record = app as unknown as { capabilities?: unknown; blueprint?: { capabilities?: unknown } | null }
    const caps = (record.capabilities ?? record.blueprint?.capabilities) as {
      data?: { required?: boolean }
      authentication?: { required?: boolean }
      storage?: { fileStorageRequired?: boolean }
      commerce?: { required?: boolean; orders?: boolean }
      email?: { required?: boolean }
    } | undefined
    if (!caps || typeof caps !== 'object') continue
    if (caps.data?.required || caps.authentication?.required || caps.storage?.fileStorageRequired) add({ name: 'Neon', type: 'Database' }, scope)
    if (caps.authentication?.required) add({ name: 'Seltra Auth', type: 'Authentication' }, scope)
    if (caps.commerce?.required && caps.commerce.orders !== false) add({ name: 'Moolre', type: 'Payment' }, scope)
    if (caps.email?.required) add({ name: 'Resend', type: 'Email' }, scope)
    if (caps.storage?.fileStorageRequired) add({ name: 'Cloudflare R2', type: 'Storage' }, scope)
  }
  return [...connectors.values()]
}

function ConnectorLogo({ name }: { name: string }) {
  const provider = name.toLowerCase()
  if (provider === 'moolre') {
    return <Image src="/seltra/moolre-icon.png" alt="" width={24} height={24} className="h-6 w-6 rounded-full object-cover" />
  }
  const mark = provider === 'paystack' ? 'P' : provider === 'neon' ? 'N' : provider === 'supabase' ? 'S' : name.slice(0, 1)
  const colors = provider === 'paystack'
    ? 'bg-[#00c3f7] text-[#042b45]'
    : provider === 'neon'
      ? 'bg-[#00e599] text-[#12332b]'
      : provider === 'supabase'
        ? 'bg-[#3ecf8e] text-[#12332b]'
        : 'bg-white/10 text-white/70'
  return <span aria-hidden="true" className={`grid h-6 w-6 place-items-center rounded-full text-[12px] font-bold ${colors}`}>{mark}</span>
}

function SettingsSwitch({ on, onClick, label, disabled }: { on: boolean; onClick: () => void; label: string; disabled?: boolean }) {
  const language = useDashboardLanguage()
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={translateDashboardText(label, language)} onClick={onClick} disabled={disabled} className={cn('relative h-[22px] w-[38px] shrink-0 rounded-full transition-colors after:absolute after:-inset-x-1.5 after:-inset-y-3 disabled:cursor-not-allowed disabled:opacity-50', on ? 'bg-[#148754]' : 'bg-[#3a3a38]')}>
      <span className={cn('absolute top-[2px] h-[18px] w-[18px] rounded-full bg-white shadow-sm transition-all', on ? 'left-[18px]' : 'left-[2px]')} />
    </button>
  )
}

function SettingsChoice({ options, value, onChange }: { options: string[]; value: string; onChange: (value: string) => void }) {
  const language = useDashboardLanguage()
  return (
    <div className="inline-flex shrink-0 rounded-lg bg-[#2c2c2a] p-0.5">
      {options.map((option) => (
        <button key={option} type="button" aria-pressed={value === option} onClick={() => onChange(option)} className={cn('h-7 rounded-md px-3 text-[12.5px] leading-none', value === option ? 'bg-[#3f3f3d] text-white' : 'text-white/55 hover:text-white')}>{translateDashboardText(option, language)}</button>
      ))}
    </div>
  )
}

function SettingsRow({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  const language = useDashboardLanguage()
  return (
    <div className="flex items-center justify-between gap-4 border-b border-white/[0.08] py-3.5 lg:gap-8">
      <div className="min-w-0">
        <div className="text-[13.5px] leading-tight text-white">{translateDashboardText(label, language)}</div>
        {hint && <p className="mt-1 max-w-md text-[12px] leading-snug text-white/40">{translateDashboardText(hint, language)}</p>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  )
}

function SettingsPick({ value, onChange, options }: { value: string; onChange: (value: string) => void; options: string[] }) {
  const language = useDashboardLanguage()
  return (
    <label className="relative inline-flex h-8 items-center">
      <select value={value} onChange={(event) => onChange(event.target.value)} className="h-8 appearance-none bg-transparent pr-5 text-right text-[13px] text-white/75 outline-none">
        {options.map((item) => <option key={item} value={item}>{translateDashboardText(item, language)}</option>)}
      </select>
      <ChevronDown className="pointer-events-none absolute right-0 h-3.5 w-3.5 text-white/45" />
    </label>
  )
}

function filledText(...values: Array<string | null | undefined>) {
  for (const value of values) {
    const text = value?.trim()
    if (text) return text
  }
  return ''
}

type SiteVisitsData = {
  configured: boolean
  unavailable?: boolean
  days: number
  total: number
  daily: Array<{ day: string; visits: number }>
  sources: Array<{ name: string; visits: number }>
  pages: Array<{ name: string; visits: number }>
  countries: Array<{ name: string; visits: number }>
  devices: Array<{ name: string; visits: number }>
}

const SOURCE_TILES: Array<[string, string]> = [['search', 'Search'], ['social', 'Social'], ['referral', 'Referral'], ['direct', 'Direct']]

function regionName(code: string) {
  try { return new Intl.DisplayNames(['en'], { type: 'region' }).of(code.toUpperCase()) || code } catch { return code }
}

/** Settings > Analytics: visits to the published site (counted by the subdomain router, read through the Backend). */
const siteVisitsCache = new Map<string, SiteVisitsData>()

/** One point per day of the range (zero when nothing was counted), so a single busy day still draws a line. */
function fillDays(daily: Array<{ day: string; visits: number }>, days: number) {
  const byDay = new Map(daily.map((row) => [row.day, row.visits]))
  const out: Array<{ day: string; visits: number }> = []
  const today = new Date()
  for (let i = days - 1; i >= 0; i--) {
    const day = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - i)).toISOString().slice(0, 10)
    out.push({ day, visits: byDay.get(day) ?? 0 })
  }
  return out
}

function SiteAnalyticsSettings({ store }: { store: StoreData | null }) {
  const [days, setDays] = useState(7)
  const storeId = store?.id
  const [data, setData] = useState<SiteVisitsData | null>(() => (storeId ? siteVisitsCache.get(`${storeId}:7`) ?? null : null))
  const [loading, setLoading] = useState(false)
  const published = Boolean(store?.dashboardApp?.publishedUrl)
  const address = (store?.dashboardApp?.publishedUrl || '').replace(/^https?:\/\//, '').replace(/\/$/, '')
  useEffect(() => {
    if (!storeId) { setData(null); return }
    let cancelled = false
    const cached = siteVisitsCache.get(`${storeId}:${days}`)
    setData(cached ?? null)
    setLoading(true)
    void apiFetch<SiteVisitsData>(`/api/v5/seltra/store/${encodeURIComponent(storeId)}/visits?days=${days}`).then((result) => {
      if (cancelled) return
      if (result.data && result.data.configured && !result.data.unavailable) siteVisitsCache.set(`${storeId}:${days}`, result.data)
      setData(result.data ?? cached ?? null)
      setLoading(false)
    })
    return () => { cancelled = true }
  }, [storeId, days])

  const card = 'rounded-xl border border-white/10 bg-[#2c2c2a] p-4'
  const max = Math.max(1, ...(data?.daily.map((point) => point.visits) ?? [1]))
  const points = data?.configured && !data.unavailable ? fillDays(data.daily, days) : []
  const width = 560
  const height = 140
  const step = points.length > 1 ? width / (points.length - 1) : width
  const path = points.map((point, index) => `${index === 0 ? 'M' : 'L'}${(index * step).toFixed(1)},${(height - (point.visits / max) * (height - 12) - 4).toFixed(1)}`).join(' ')
  const sourceCount = (name: string) => data?.sources.find((row) => row.name === name)?.visits ?? 0
  const deviceTotal = data?.devices.reduce((sum, row) => sum + row.visits, 0) ?? 0
  const list = (title: string, rows: Array<{ name: string; visits: number }> | undefined, label: (name: string) => string = (name) => name) => (
    <div className={card}>
      <p className="text-[13px] font-semibold text-white/80">{title}</p>
      {rows && rows.length ? (
        <ul className="mt-3 space-y-1.5">
          {rows.map((row) => (
            <li key={row.name} className="relative flex items-center justify-between overflow-hidden rounded-md px-2.5 py-1.5 text-[13px]">
              <span aria-hidden="true" className="absolute inset-y-0 left-0 rounded-md bg-white/[0.07]" style={{ width: `${Math.max(4, (row.visits / Math.max(1, rows[0].visits)) * 100)}%` }} />
              <span className="relative min-w-0 truncate">{label(row.name)}</span>
              <span className="relative ml-3 tabular-nums text-white/70">{row.visits}</span>
            </li>
          ))}
        </ul>
      ) : <p className="mt-3 text-[13px] text-white/40">No data yet</p>}
    </div>
  )

  return (
    <div className="max-w-[760px]">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-[17px] font-semibold tracking-[-0.02em]">Analytics</h2>
          <p className="mt-1 text-[13px] text-white/50">{published ? address : 'Not published yet. Visits will appear here as soon as your site goes live.'}</p>
        </div>
        {storeId && (
          <select value={days} onChange={(event) => setDays(Number(event.target.value))} aria-label="Date range" className="h-9 rounded-lg border border-white/10 bg-[#2c2c2a] px-3 text-[13px] text-white outline-none">
            <option value={7}>Last 7 days</option>
            <option value={30}>Last 30 days</option>
            <option value={90}>Last 90 days</option>
          </select>
        )}
      </div>

      {!storeId && <div className={`${card} mt-5 text-[13px] text-white/60`}>Open a store to see its visits.</div>}
      {storeId && loading && !data && (
        <div className="mt-5 animate-pulse" aria-busy="true" aria-label="Loading visits">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">{[0, 1, 2, 3, 4].map((n) => <div key={n} className="h-[78px] rounded-xl bg-white/[0.06]" />)}</div>
          <div className="mt-3 h-[220px] rounded-xl bg-white/[0.06]" />
          <div className="mt-3 grid gap-3 sm:grid-cols-2"><div className="h-[120px] rounded-xl bg-white/[0.06]" /><div className="h-[120px] rounded-xl bg-white/[0.06]" /></div>
        </div>
      )}
      {storeId && !loading && !data && <div className={`${card} mt-5 text-[13px] text-white/60`}>Visits could not be loaded right now. Try again in a moment.</div>}
      {storeId && data && !data.configured && <div className={`${card} mt-5 text-[13px] text-white/60`}>Visit tracking is not set up for this workspace yet.</div>}
      {storeId && data?.configured && data.unavailable && <div className={`${card} mt-5 text-[13px] text-white/60`}>Visits could not be loaded right now. Try again in a moment.</div>}

      {storeId && data?.configured && !data.unavailable && (
        <>
          <div className="mt-5 grid grid-cols-2 gap-2 sm:grid-cols-5">
            <div className={card}><p className="text-[12px] text-white/50">All</p><p className="mt-1 text-[20px] font-semibold tabular-nums">{data.total}</p></div>
            {SOURCE_TILES.map(([id, label]) => <div key={id} className={card}><p className="text-[12px] text-white/50">{label}</p><p className="mt-1 text-[20px] font-semibold tabular-nums">{sourceCount(id)}</p></div>)}
          </div>
          <div className={`${card} mt-3`}>
            <div className="flex items-baseline justify-between"><p className="text-[13px] font-semibold text-white/80">Visits</p><p className="text-[20px] font-semibold tabular-nums">{data.total}</p></div>
            {points.length ? (
              <>
                <svg viewBox={`0 0 ${width} ${height}`} className="mt-3 h-[140px] w-full" preserveAspectRatio="none" role="img" aria-label={`Visits per day, ${data.total} in total`}>
                  <path d={`${path} L${((points.length - 1) * step).toFixed(1)},${height} L0,${height} Z`} fill="rgba(52,211,153,0.12)" />
                  <path d={path} fill="none" stroke="rgb(52,211,153)" strokeWidth="2" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
                </svg>
                <div className="mt-1 flex justify-between text-[11px] text-white/40"><span>{points[0].day}</span><span>{points[points.length - 1].day}</span></div>
              </>
            ) : <p className="mt-3 text-[13px] text-white/40">No visits in this period yet.</p>}
          </div>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            {list('Sources', data.sources, (name) => name.charAt(0).toUpperCase() + name.slice(1))}
            {list('Pages', data.pages)}
          </div>
          <div className="mt-3">
            <p className="mb-2 text-[13px] font-semibold text-white/80">Visitor profile</p>
            <div className="grid gap-3 sm:grid-cols-2">
              {list('Countries', data.countries, (name) => (name === 'XX' ? 'Unknown' : regionName(name)))}
              <div className={card}>
                <p className="text-[13px] font-semibold text-white/80">Devices</p>
                {data.devices.length ? (
                  <ul className="mt-3 space-y-1.5">
                    {data.devices.map((row) => (
                      <li key={row.name} className="flex items-center justify-between rounded-md px-2.5 py-1.5 text-[13px]"><span className="capitalize">{row.name}</span><span className="tabular-nums text-white/70">{deviceTotal ? `${((row.visits / deviceTotal) * 100).toFixed(1)}%` : '0%'}</span></li>
                    ))}
                  </ul>
                ) : <p className="mt-3 text-[13px] text-white/40">No data yet</p>}
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  )
}

type DeliveryRulesForm = { mode: 'free' | 'flat' | 'zones' | 'pickup'; fee?: number; freeOver?: number; zones?: Array<{ id?: string; label: string; fee: number; areas?: string[] }>; otherFee?: number; source?: 'planner' | 'merchant' }

/** The merchant's delivery pricing for one store. Saved per store; the server applies it at checkout. */
function DeliveryPricingCard({ store, onStoreUpdated }: { store: StoreData | null; onStoreUpdated: (store: StoreData) => void }) {
  const storeId = storeIdOf(store)
  // What is in force now, including anything answered while the store was being built or said to the agent since.
  const { data: delivery, reload: reloadDelivery } = useTabData<{ rules: DeliveryRulesForm | null; sells: boolean }>(storeId ? `/api/v5/seltra/store/${encodeURIComponent(storeId)}/delivery` : null)
  const saved = delivery?.rules ?? null
  const [wanted, setWanted] = useState(false)
  const [mode, setMode] = useState<DeliveryRulesForm['mode']>(saved?.mode ?? 'flat')
  const [fee, setFee] = useState(saved?.fee !== undefined ? String(saved.fee) : '')
  const [freeOver, setFreeOver] = useState(saved?.freeOver !== undefined ? String(saved.freeOver) : '')
  const [otherFee, setOtherFee] = useState(saved?.otherFee !== undefined ? String(saved.otherFee) : '')
  const [zones, setZones] = useState<Array<{ label: string; fee: string }>>(saved?.zones?.length ? saved.zones.map((zone) => ({ label: zone.label, fee: String(zone.fee) })) : [{ label: '', fee: '' }])
  const [saving, setSaving] = useState(false)
  const [testBasket, setTestBasket] = useState('100')
  const [testTown, setTestTown] = useState('')
  const [quote, setQuote] = useState<string>('')
  const field = 'h-9 w-full rounded-lg border border-white/10 bg-[#141414] px-3 text-[13px] text-white caret-white outline-none placeholder:text-white/35 focus:ring-1 focus:ring-[#1f8f4a]'

  useEffect(() => {
    const rules = saved
    setMode(rules?.mode ?? 'flat')
    setFee(rules?.fee !== undefined ? String(rules.fee) : '')
    setFreeOver(rules?.freeOver !== undefined ? String(rules.freeOver) : '')
    setOtherFee(rules?.otherFee !== undefined ? String(rules.otherFee) : '')
    setZones(rules?.zones?.length ? rules.zones.map((zone) => ({ label: zone.label, fee: String(zone.fee) })) : [{ label: '', fee: '' }])
    setQuote('')
  }, [storeId, saved])
  useEffect(() => { setWanted(false) }, [storeId])

  const payload = () => ({
    mode,
    ...(mode === 'flat' ? { fee: Number(fee) } : {}),
    ...(mode === 'flat' || mode === 'zones' ? { freeOver: freeOver === '' ? undefined : Number(freeOver) } : {}),
    ...(mode === 'zones' ? { zones: zones.filter((zone) => zone.label.trim() && zone.fee !== '').map((zone) => ({ label: zone.label.trim(), fee: Number(zone.fee) })), otherFee: otherFee === '' ? undefined : Number(otherFee) } : {}),
  })

  const save = async () => {
    if (!storeId || saving) return
    if (mode === 'flat' && (fee === '' || !(Number(fee) >= 0))) { toast.error('Enter the delivery fee'); return }
    if (mode === 'zones' && !zones.some((zone) => zone.label.trim() && zone.fee !== '')) { toast.error('Add at least one area with a price'); return }
    setSaving(true)
    const { data, error } = await apiFetch<StoreData>(`/api/v5/seltra/store/${encodeURIComponent(storeId)}/fulfillment`, {
      method: 'PATCH',
      body: JSON.stringify({ deliveryRules: payload(), fulfillmentMode: mode === 'pickup' ? 'pickup' : 'delivery' }),
    })
    setSaving(false)
    if (error || !data) { toast.error(error || 'Could not save delivery pricing'); return }
    onStoreUpdated(data)
    void reloadDelivery()
    toast.success('Delivery pricing saved. Customers are charged this at checkout.')
  }

  const test = async () => {
    if (!store?.slug) return
    const params = new URLSearchParams({ subtotal: String(Number(testBasket) || 0), town: testTown })
    const { data } = await apiFetch<{ fee: number; label: string }>(`/api/v5/storefront/${encodeURIComponent(store.slug)}/delivery-quote?${params.toString()}`)
    setQuote(data ? `${data.fee === 0 ? 'Free' : money(data.fee)} - ${data.label}` : 'Could not get a quote')
  }

  const MODES: Array<[DeliveryRulesForm['mode'], string, string]> = [
    ['flat', 'One fee', 'The same price everywhere'],
    ['zones', 'By area', 'A price for each town or region'],
    ['free', 'Free delivery', 'You cover delivery'],
    ['pickup', 'Pickup only', 'Customers collect from you'],
  ]

  // A plain website has nothing to deliver: offer the settings without putting them on the page.
  if (!storeId || !delivery) return null
  if (!delivery.sells && !wanted) {
    return <button type="button" onClick={() => setWanted(true)} className="mt-6 inline-flex items-center gap-1.5 text-[12px] text-[#3ddc84] hover:underline"><Plus className="h-3.5 w-3.5" /> Set up delivery pricing</button>
  }

  return (
    <section className="mt-6 rounded-xl border border-white/10 bg-[#1a1a19] p-4 lg:max-w-3xl">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-[14px] font-semibold">Delivery &amp; pricing</h3>
          <p className="mt-0.5 text-[12px] text-white/45">How {store?.name ?? 'this store'} charges for delivery. Added to the order at checkout.</p>
        </div>
        {saved && <span className="rounded-full border border-white/10 px-2 py-0.5 text-[11px] text-white/50">{saved.source === 'merchant' ? 'Set by you' : 'From your store questions'}</span>}
      </div>
      <div className="mt-3 grid gap-2 sm:grid-cols-4">
        {MODES.map(([id, label, hint]) => (
          <button key={id} type="button" onClick={() => setMode(id)} className={cn('rounded-lg border px-3 py-2 text-left', mode === id ? 'border-[#3ddc84] bg-[#3ddc84]/10' : 'border-white/10 hover:bg-white/5')}>
            <div className="text-[13px] font-medium">{label}</div>
            <div className="mt-0.5 text-[11px] text-white/45">{hint}</div>
          </button>
        ))}
      </div>
      {mode === 'flat' && (
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1 text-[12px] text-white/60">Delivery fee (GH₵)<input value={fee} onChange={(event) => setFee(event.target.value)} inputMode="decimal" placeholder="e.g. 30" className={field} /></label>
          <label className="grid gap-1 text-[12px] text-white/60">Free when products reach (GH₵, optional)<input value={freeOver} onChange={(event) => setFreeOver(event.target.value)} inputMode="decimal" placeholder="e.g. 300" className={field} /></label>
        </div>
      )}
      {mode === 'zones' && (
        <div className="mt-3 space-y-2">
          {zones.map((zone, index) => (
            <div key={index} className="grid grid-cols-[1fr_7rem_auto] gap-2">
              <input value={zone.label} onChange={(event) => setZones((current) => current.map((item, i) => i === index ? { ...item, label: event.target.value } : item))} placeholder="Area, e.g. Accra" className={field} />
              <input value={zone.fee} onChange={(event) => setZones((current) => current.map((item, i) => i === index ? { ...item, fee: event.target.value } : item))} inputMode="decimal" placeholder="GH₵" className={field} />
              <button type="button" aria-label="Remove area" onClick={() => setZones((current) => current.length > 1 ? current.filter((_, i) => i !== index) : [{ label: '', fee: '' }])} className="grid h-9 w-9 place-items-center rounded-lg border border-white/10 text-white/60 hover:bg-white/5"><Trash2 className="h-3.5 w-3.5" /></button>
            </div>
          ))}
          <button type="button" onClick={() => setZones((current) => [...current, { label: '', fee: '' }])} className="inline-flex items-center gap-1 text-[12px] text-[#3ddc84]"><Plus className="h-3.5 w-3.5" /> Add area</button>
          <div className="grid gap-3 pt-1 sm:grid-cols-2">
            <label className="grid gap-1 text-[12px] text-white/60">Everywhere else (GH₵, optional)<input value={otherFee} onChange={(event) => setOtherFee(event.target.value)} inputMode="decimal" placeholder="e.g. 50" className={field} /></label>
            <label className="grid gap-1 text-[12px] text-white/60">Free when products reach (GH₵, optional)<input value={freeOver} onChange={(event) => setFreeOver(event.target.value)} inputMode="decimal" placeholder="e.g. 300" className={field} /></label>
          </div>
        </div>
      )}
      <div className="mt-4 flex flex-wrap items-end gap-2">
        <button type="button" onClick={() => void save()} disabled={saving || !storeId} className="h-9 rounded-lg bg-[#1f8f4a] px-4 text-[13px] text-white hover:bg-[#187a3e] disabled:opacity-50">{saving ? 'Saving...' : 'Save delivery pricing'}</button>
        {saved && (
          <div className="ml-auto flex flex-wrap items-end gap-2">
            <label className="grid gap-1 text-[11px] text-white/45">Try a basket (GH₵)<input value={testBasket} onChange={(event) => setTestBasket(event.target.value)} inputMode="decimal" className={cn(field, 'w-24')} /></label>
            <label className="grid gap-1 text-[11px] text-white/45">Town<input value={testTown} onChange={(event) => setTestTown(event.target.value)} placeholder="optional" className={cn(field, 'w-32')} /></label>
            <button type="button" onClick={() => void test()} className="h-9 rounded-lg border border-white/15 px-3 text-[13px] text-white/80 hover:bg-white/5">Check price</button>
          </div>
        )}
      </div>
      {quote && <p className="mt-2 text-[12px] text-[#3ddc84]">{quote}</p>}
    </section>
  )
}

function ProfileCenterTab({ mode, activeStore: activeStoreProp, user, stores, credits, merchantProfile, coreSettingsApi, onStoreUpdated, onProfileUpdated, onPreferencesUpdated, onUpgradePro, sessions, sessionsLoading, onSessionsUpdated, onClose }: {
  mode: 'account' | 'billing' | 'domains' | 'help' | 'agent' | 'advanced' | 'site-analytics' | 'settings' | 'danger'
  activeStore: StoreData | null
  user: { id?: string; email: string; name: string; joinedAt?: string; plan?: 'free' | 'premium'; preferences?: Record<string, unknown> } | null
  stores: StoreData[]
  credits: { used: number; limit: number; balance?: number; held?: number; resetsAt: string; period?: 'day' | 'month'; monthlyCap?: number; monthlyRemaining?: number } | null
  merchantProfile?: { businessType?: string; businessName?: string; storeName?: string; whatYouSell?: string; basedIn?: string } | null
  coreSettingsApi: CoreSettingsApi
  onStoreUpdated: (s: StoreData) => void
  onProfileUpdated: (name: string) => void
  onPreferencesUpdated: (preferences: Record<string, unknown>) => void
  onUpgradePro: () => void
  sessions: SessionInfo[]
  sessionsLoading: boolean
  onSessionsUpdated: (sessions: SessionInfo[]) => void
  onClose?: () => void
}) {
  // Settings always act on a project: the open one, else the most recently edited. No "select a store first" step.
  // Raw tenants only carry `apps`; the project cards attach `dashboardApp` (published URL, status). Do the same for
  // every store used here, including the open one, so Domain and Analytics see the real published state.
  const activeStore = useMemo<StoreData | null>(() => {
    const withApp = (store: StoreData): StoreData => {
      if (store.dashboardApp) return store
      const apps = store.apps?.length ? store.apps : stores.find((candidate) => candidate.id === store.id)?.apps
      if (!apps?.length) return store
      const app = apps.find((item) => item.publishedUrl) ?? [...apps].sort((x, y) => new Date(y.updatedAt ?? 0).getTime() - new Date(x.updatedAt ?? 0).getTime())[0]
      return { ...store, updatedAt: app.updatedAt || store.updatedAt, dashboardApp: app }
    }
    if (activeStoreProp) return withApp(activeStoreProp)
    if (!stores.length) return null
    return stores.map(withApp).sort((x, y) => new Date(y.updatedAt ?? 0).getTime() - new Date(x.updatedAt ?? 0).getTime())[0]
  }, [activeStoreProp, stores])
  const storeContext = (activeStore as (StoreData & { merchantContext?: { storeName?: string; industry?: string } | null }) | null)?.merchantContext
  const [name, setName] = useState(filledText(activeStore?.name, activeStore?.canonical?.businessName, activeStore?.canonical?.brandName, storeContext?.storeName, merchantProfile?.storeName, merchantProfile?.businessName))
  const [businessType, setBusinessType] = useState(filledText(activeStore?.businessType, activeStore?.storeDNA?.industry, storeContext?.industry, merchantProfile?.businessType))
  const [targetAudience, setTargetAudience] = useState(filledText(activeStore?.targetAudience, merchantProfile?.whatYouSell))
  const [region, setRegion] = useState('Africa')
  const [country, setCountry] = useState('Ghana')
  const [language, setLanguage] = useState('English')
  const [payout, setPayout] = useState({ method: 'mobile_money', account: '', providerCode: '1', accountName: '' })
  const [saving, setSaving] = useState(false)
  const [payoutError, setPayoutError] = useState('')
  // ── Editable subdomain state (now edited via modal) ──
  const [domainSlug, setDomainSlug] = useState(activeStore?.slug ?? '')
  const [savingDomain, setSavingDomain] = useState(false)
  const [domainError, setDomainError] = useState('')
  const [editDomainOpen, setEditDomainOpen] = useState(false)
  const [settingsQuery, setSettingsQuery] = useState('')
  const [settingsSection, setSettingsSection] = useState<SettingsSection>(() => takeRequestedSettingsSection(sectionForMode(mode)))
  const [bankOptions, setBankOptions] = useState<PayoutOption[]>([])
  const [mobileMenu, setMobileMenu] = useState(mode === 'settings')
  const [connectorQuery, setConnectorQuery] = useState('')
  const settingsBodyRef = useRef<HTMLDivElement>(null)
  const [fullName, setFullName] = useState(user?.name ?? '')
  const [workLabel, setWorkLabel] = useState('Other')
  const [privacyOpen, setPrivacyOpen] = useState<'protect' | 'use' | null>(null)
  // On by default; only Pro can turn it off (the backend enforces this and resolves the value for the plan).
  const [allowAiTraining, setAllowAiTraining] = useState(true)
  const canOptOutOfAiTraining = user?.plan === 'premium'
  const [notifyChat, setNotifyChat] = useState(false)
  const [appearance, setAppearance] = useState<AppearancePrefs>(DEFAULT_APPEARANCE)
  const [disabledConnectorKeys, setDisabledConnectorKeys] = useState<string[]>(activeStore?.preferences?.disabledConnectors ?? [])
  const [savingConnector, setSavingConnector] = useState('')
  const [deletingAccount, setDeletingAccount] = useState(false)
  const uiLanguage = useDashboardLanguage()
  const tx = (text: string) => translateDashboardText(text, uiLanguage)
  const router = useRouter()
  const { setTheme } = useTheme()
  const onPreferencesUpdatedRef = useRef(onPreferencesUpdated)
  onPreferencesUpdatedRef.current = onPreferencesUpdated

  useEffect(() => {
    const context = (activeStore as (StoreData & { merchantContext?: { storeName?: string; industry?: string } | null }) | null)?.merchantContext
    setName(filledText(activeStore?.name, activeStore?.canonical?.businessName, activeStore?.canonical?.brandName, context?.storeName, merchantProfile?.storeName, merchantProfile?.businessName))
    setBusinessType(filledText(activeStore?.businessType, activeStore?.storeDNA?.industry, context?.industry, merchantProfile?.businessType))
    setTargetAudience(filledText(activeStore?.targetAudience, merchantProfile?.whatYouSell))
    setRegion(activeStore?.preferences?.region ?? 'Africa')
    setCountry(filledText(activeStore?.country, merchantProfile?.basedIn) || 'Ghana')
    setLanguage(activeStore?.preferences?.language ?? 'English')
    setPayout({
      method: activeStore?.payoutMethod ?? 'mobile_money',
      account: activeStore?.payoutAccount ?? '',
      providerCode: activeStore?.payoutProviderCode ?? '1',
      accountName: activeStore?.payoutAccountName ?? '',
    })
    setPayoutError('')
    setDomainSlug(activeStore?.slug ?? '')
    setDomainError('')
    setEditDomainOpen(false)
    try {
      const draft = JSON.parse(localStorage.getItem(workspaceDraftKey(user?.id)) ?? 'null') as Partial<{
        name: string; businessType: string; targetAudience: string; region: string; country: string; language: string
      }> | null
      if (draft) {
        if (typeof draft.name === 'string') setName(draft.name)
        if (typeof draft.businessType === 'string') setBusinessType(draft.businessType)
        if (typeof draft.targetAudience === 'string') setTargetAudience(draft.targetAudience)
        if (typeof draft.region === 'string') setRegion(draft.region)
        if (typeof draft.country === 'string') setCountry(draft.country)
        if (typeof draft.language === 'string') setLanguage(draft.language)
      }
    } catch (error) {
      console.error('[settings] Could not load the saved workspace draft.', error)
      toast.error('The saved workspace settings draft could not be read.')
    }
  }, [activeStore, merchantProfile, user?.id])

  // ── Plan / tier (dynamic) ──────────────────────────────────────────────
  const plan: 'free' | 'premium' = user?.plan === 'premium' ? 'premium' : 'free'
  const planCaps = plan === 'premium'
    ? { maxStores: 3, maxProductsPerStore: 100 }
    : { maxStores: 1, maxProductsPerStore: 50 }
  // The same total the Products tab shows for this store, not the plan cap.
  const [productCount, setProductCount] = useState<number | null>(null)
  useEffect(() => {
    if (mode !== 'billing' || !activeStore?.id) { setProductCount(null); return }
    let cancelled = false
    setProductCount(null)
    void apiFetch<Paginated<ProductRecord>>(`/api/v5/seltra/store/${encodeURIComponent(activeStore.id)}/products?page=1&perPage=1`).then(({ data }) => { if (!cancelled) setProductCount(typeof data?.total === 'number' ? data.total : 0) })
    return () => { cancelled = true }
  }, [mode, activeStore?.id])
  const [publishPromptOpen, setPublishPromptOpen] = useState(false)
  const domainPublished = Boolean(activeStore?.dashboardApp?.publishedUrl || ['published', 'deployed'].includes(activeStore?.dashboardApp?.status?.toLowerCase() ?? ''))
  useEffect(() => {
    let cancelled = false
    void apiFetch<{ banks?: PayoutOption[] }>('/api/v5/payment/payout-options').then(({ data }) => { if (!cancelled && data?.banks?.length) setBankOptions(data.banks) })
    return () => { cancelled = true }
  }, [])
  const bankChoices = bankOptions.length ? bankOptions : GHANA_BANKS
  const payoutOptions = payout.method === 'bank' ? bankChoices : GHANA_TELCOS
  useEffect(() => {
    setSettingsSection(takeRequestedSettingsSection(sectionForMode(mode)))
    setMobileMenu(mode === 'settings')
    const clear = window.setTimeout(() => { try { sessionStorage.removeItem(SETTINGS_SECTION_KEY) } catch { /* ignore */ } }, 1500)
    return () => window.clearTimeout(clear)
  }, [mode])
  useEffect(() => {
    settingsBodyRef.current?.scrollTo({ top: 0 })
  }, [settingsSection, mobileMenu])
  useEffect(() => { setFullName(user?.name ?? '') }, [user?.name])
  useEffect(() => {
    setDisabledConnectorKeys(activeStore?.preferences?.disabledConnectors ?? [])
  }, [activeStore?.id, activeStore?.preferences?.disabledConnectors])
  useEffect(() => {
    if (!user?.id) return
    try {
      const key = dashboardPreferencesKey(user?.id)
      const local = JSON.parse(localStorage.getItem(key) ?? '{}') as DashboardPreferences
      const legacyAppearance = JSON.parse(localStorage.getItem('seltra:appearance') ?? 'null') as Partial<AppearancePrefs> | null
      const legacyChat = localStorage.getItem('seltra:notify-chat')
      const legacyWorkLabel = localStorage.getItem('seltra:work-label')
      local.appearance = { ...sanitizeAppearancePreferences(legacyAppearance), ...sanitizeAppearancePreferences(local.appearance) }
      if (legacyChat === '0' || legacyChat === '1') local.notifyChat = legacyChat === '1'
      if (legacyWorkLabel && !local.workLabel) local.workLabel = legacyWorkLabel
      const remote = (user?.preferences ?? {}) as DashboardPreferences
      const remotePrivacy = sanitizePrivacyPreferences(remote.privacy)
      const saved = { ...local, ...remote }
      setAppearance({ ...DEFAULT_APPEARANCE, ...sanitizeAppearancePreferences(local.appearance), ...sanitizeAppearancePreferences(remote.appearance) })
      setWorkLabel(saved.workLabel ?? 'Other')
      setNotifyChat(saved.notifyChat ?? false)
      setAllowAiTraining(remotePrivacy.allowAiTraining ?? true)
      if (legacyAppearance || legacyChat !== null || legacyWorkLabel !== null) {
        localStorage.setItem(key, JSON.stringify(local))
        localStorage.removeItem('seltra:appearance')
        localStorage.removeItem('seltra:notify-chat')
        localStorage.removeItem('seltra:work-label')
      }
    } catch { /* keep defaults */ }
  }, [user?.id, user?.preferences])

  useEffect(() => {
    if (!user?.id) return
    const key = dashboardPreferencesKey(user.id)
    const syncPending = async () => {
      if (localStorage.getItem(`${key}:pending`) !== '1') return
      let preferences: DashboardPreferences
      try {
        preferences = JSON.parse(localStorage.getItem(key) ?? '{}') as DashboardPreferences
      } catch {
        toast.error('Saved dashboard preferences are unreadable and could not be synced.')
        return
      }
      const { data, error } = await apiFetch<{ preferences: Record<string, unknown> }>('/api/v5/auth/preferences/dashboard', {
        method: 'PATCH',
        body: JSON.stringify({ preferences }),
      })
      if (error || !data) {
        toast.error(`Could not sync saved dashboard preferences: ${error || 'No response'}`)
        return
      }
      localStorage.removeItem(`${key}:pending`)
      onPreferencesUpdatedRef.current(data.preferences)
      toast.success('Dashboard preferences synced to your account')
    }
    if (navigator.onLine) void syncPending()
    window.addEventListener('online', syncPending)
    return () => window.removeEventListener('online', syncPending)
  }, [user?.id])

  useEffect(() => {
    const root = document.documentElement
    root.dataset.seltraChatSize = appearance.textSize
    root.dataset.seltraChatWidth = appearance.width
    root.dataset.seltraMotion = appearance.motion === 'Reduced' ? 'reduced' : 'system'
    root.dataset.seltraChatFont = appearance.font
    setDashboardLanguage(appearance.language)
    root.style.zoom = `${appearance.zoom}%`
    root.style.removeProperty('--seltra-ui-font')
    root.style.setProperty('--seltra-chat-font', chatFontFamily(appearance.font))
    setTheme(appearance.theme)
  }, [appearance, setTheme])

  const saveAccount = async () => {
    const id = storeIdOf(activeStore)
    if (saving) return
    if (!id) {
      try {
        localStorage.setItem(workspaceDraftKey(user?.id), JSON.stringify({ name, businessType, targetAudience, region, country, language }))
        toast.success('Workspace settings draft saved on this browser.')
      } catch (error) {
        console.error('[settings] Could not save the workspace draft.', error)
        toast.error('Could not save workspace settings on this browser.')
      }
      return
    }
    setSaving(true)
    let accountName = payout.accountName
    if (payout.account) {
      setPayoutError('')
      const validation = await apiFetch<{ accountName?: string }>(`/api/v5/payment/payout/validate`, {
        method: 'POST',
        body: JSON.stringify({ tenantId: id, method: payout.method, providerCode: payout.providerCode, account: payout.account }),
      })
      if (validation.error || !validation.data?.accountName) {
        setSaving(false)
        const message = validation.error || 'Could not validate payout account'
        setPayoutError(message)
        toast.error(message)
        return
      }
      accountName = validation.data.accountName
      setPayout((current) => ({ ...current, accountName }))
    }
    const selectedProvider = payoutOptions.find((item) => item.code === payout.providerCode)
    const { data, error } = await apiFetch<StoreData>(`/api/v5/seltra/store/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({
        name, businessType, targetAudience, region, country, language,
        payoutMethod: payout.method,
        payoutProvider: selectedProvider?.label,
        payoutProviderCode: payout.providerCode,
        payoutAccount: payout.account,
      }),
    })
    setSaving(false)
    if (error || !data) { toast.error(error || 'Could not save account'); return }
    localStorage.removeItem(workspaceDraftKey(user?.id))
    onStoreUpdated(data)
    toast.success(accountName ? `Account updated for ${accountName}` : 'Account updated')
  }

  // ── Save the merchant's chosen subdomain from the edit modal. Only touches
  // slug/storeUrl on the tenant — products, orders, payments stay untouched. ──
  const saveDomainSlug = async () => {
    const id = storeIdOf(activeStore)
    if (!id || savingDomain) return
    const normalized = domainSlug.trim().toLowerCase()

    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(normalized)) {
      setDomainError('Use lowercase letters, numbers, and hyphens only — no leading, trailing, or double hyphens.')
      return
    }
    if (normalized.length < 3 || normalized.length > 63) {
      setDomainError('Subdomain must be between 3 and 63 characters.')
      return
    }
    if (normalized === activeStore?.slug) {
      setDomainError('')
      setEditDomainOpen(false)
      return
    }

    setDomainError('')
    setSavingDomain(true)
    const { data, error } = await apiFetch<StoreData>(`/api/v5/seltra/store/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ slug: normalized }),
    })
    setSavingDomain(false)
    if (error || !data) {
      setDomainError(error || 'Could not update subdomain')
      toast.error(error || 'Could not update subdomain')
      return
    }
    setDomainSlug(data.slug)
    onStoreUpdated(data)
    setEditDomainOpen(false)
    toast.success('Subdomain updated')
  }

  const fieldClass = 'h-11 w-full rounded-lg border border-white/10 bg-[#141414] px-3 text-[14px] text-white caret-white outline-none placeholder:text-white/35 focus:ring-1 focus:ring-[#1f8f4a] disabled:text-white disabled:opacity-100 lg:h-9 lg:text-[13px]'
  const dangerActionButtonClass = 'inline-flex h-10 flex-shrink-0 items-center justify-center rounded-lg bg-[#dc2626] px-4 text-[13px] font-medium text-white transition-colors hover:bg-[#b91c1c] disabled:cursor-not-allowed disabled:opacity-60 lg:h-8 lg:px-3'
  const device = currentDevice()
  const connectors = storeConnectors(activeStore)
  const orgId = user?.id || ''
  const mobileSectionIds = ['general', 'account', 'billing', 'workflow', 'domain', 'privacy', 'danger']
  const visibleNav = SETTINGS_NAV.filter((item) => tx(item.label).toLowerCase().includes(settingsQuery.trim().toLowerCase()))
  const menuNav = visibleNav.filter((item) => mobileSectionIds.includes(item.id))
  const sectionTitle = SETTINGS_NAV.find((item) => item.id === settingsSection)?.label ?? 'Settings'
  const shownConnectors = connectors.filter((connector) => connector.name.toLowerCase().includes(connectorQuery.trim().toLowerCase()))
  const persistDashboardPreferences = async (patch: DashboardPreferences) => {
    const key = dashboardPreferencesKey(user?.id)
    let local: DashboardPreferences
    try {
      local = JSON.parse(localStorage.getItem(key) ?? '{}') as DashboardPreferences
    } catch {
      toast.error('Could not read the saved dashboard preferences. Reset them before continuing.')
      return false
    }
    const next = {
      ...local,
      ...patch,
      ...(patch.appearance ? { appearance: { ...local.appearance, ...patch.appearance } } : {}),
      ...(patch.privacy ? { privacy: { ...sanitizePrivacyPreferences(local.privacy), ...patch.privacy } } : {}),
    }
    localStorage.setItem(key, JSON.stringify(next))
    const { data, error } = await apiFetch<{ preferences: Record<string, unknown> }>('/api/v5/auth/preferences/dashboard', {
      method: 'PATCH',
      body: JSON.stringify({ preferences: patch }),
    })
    if (error || !data) {
      localStorage.setItem(`${key}:pending`, '1')
      toast.error(`Saved on this device only. Account sync failed: ${error || 'No response'}`)
      return false
    }
    localStorage.removeItem(`${key}:pending`)
    onPreferencesUpdated(data.preferences)
    return true
  }
  const patchAppearance = (patch: Partial<AppearancePrefs>) => {
    if (patch.language) setDashboardLanguage(patch.language)
    if (patch.responseAlerts === true) {
      void (async () => {
        if (!('Notification' in window)) {
          toast.error('This browser does not support desktop notifications.')
          return
        }
        const permission = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission()
        if (permission !== 'granted') {
          toast.error('Allow notifications in your browser to enable response alerts.')
          return
        }
        setAppearance((current) => ({ ...current, ...patch }))
        await persistDashboardPreferences({ appearance: patch })
      })()
      return
    }
    setAppearance((current) => ({ ...current, ...patch }))
    void persistDashboardPreferences({ appearance: patch })
  }
  const saveDisplayName = async () => {
    const nextName = fullName.trim()
    if (!nextName) { toast.error('Enter your full name.'); return }
    const { data, error } = await apiFetch<{ user: { name?: string } }>('/api/v5/auth/profile', {
      method: 'PATCH',
      body: JSON.stringify({ name: nextName }),
    })
    if (error || !data) { toast.error(error || 'Could not save your profile'); return }
    onProfileUpdated(data.user.name ?? nextName)
    toast.success('Profile updated')
  }
  const deleteAccount = async () => {
    if (deletingAccount) return
    if (!window.confirm('Delete your account and sign out on all devices? You will no longer be able to sign in, and your stores and orders will be retained.')) return
    setDeletingAccount(true)
    const { data, error } = await apiFetch<{ success: boolean }>('/api/v5/auth/account', { method: 'DELETE' })
    setDeletingAccount(false)
    if (error || !data?.success) {
      toast.error(error || 'Could not delete your account.')
      return
    }
    clearAuth()
    toast.success('Your account has been deleted.')
    router.replace('/auth')
  }
  const toggleConnector = async (connector: StoreConnector) => {
    const id = storeIdOf(activeStore)
    if (!id) {
      toast.error('Select a store before changing its connectors.')
      return
    }
    const disabled = new Set(disabledConnectorKeys)
    if (disabled.has(connector.id)) disabled.delete(connector.id)
    else disabled.add(connector.id)
    setSavingConnector(connector.id)
    const { data, error } = await apiFetch<StoreData>(`/api/v5/seltra/store/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ disabledConnectors: [...disabled] }),
    })
    setSavingConnector('')
    if (error || !data) {
      toast.error(error || `Could not update ${connector.name}.`)
      return
    }
    setDisabledConnectorKeys([...disabled])
    onStoreUpdated(data)
  }

  return (
    <div className="settings-backdrop fixed inset-0 z-[80] flex bg-black/70 backdrop-blur-[3px] lg:items-center lg:justify-center lg:bg-black/55 lg:p-6" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose?.() }} onKeyDown={(event) => { if (event.key === 'Escape') onClose?.() }} role="presentation">
      <div role="dialog" aria-modal="true" aria-label="Settings" className="settings-dialog flex h-dvh w-full flex-col overflow-hidden bg-[#1c1c1c] shadow-[0_24px_80px_rgba(0,0,0,0.45)] lg:h-[min(720px,calc(100dvh-2rem))] lg:max-w-[980px] lg:flex-row lg:rounded-2xl">
      <aside className={cn('flex min-h-0 w-full flex-1 flex-col bg-[#1c1c1c] px-5 pb-8 pt-5 text-white lg:w-[228px] lg:flex-none lg:bg-black lg:px-3 lg:pb-3 lg:pt-3', !mobileMenu && 'hidden lg:flex')}>
        <div className="mb-5 flex min-w-0 items-center gap-2 lg:hidden">
          <h2 className="min-w-0 shrink text-[clamp(1.35rem,6.5vw,1.75rem)] font-semibold leading-none tracking-[-0.03em]">{tx('Settings')}</h2>
          <label className="mobile-glass ml-auto flex h-11 w-[9.75rem] min-w-0 max-w-[9.75rem] flex-1 items-center gap-2 rounded-full px-3 text-white/90">
            <Search className="relative z-10 h-4 w-4 shrink-0 text-white/70" />
            <input value={settingsQuery} onChange={(event) => setSettingsQuery(event.target.value)} placeholder={tx('Search')} aria-label={tx('Search settings')} className="relative z-10 w-full min-w-0 bg-transparent text-[15px] text-white outline-none placeholder:text-white/70" />
          </label>
          <button type="button" onClick={() => onClose?.()} aria-label={tx('Close settings')} className="mobile-glass grid h-11 w-11 shrink-0 place-items-center rounded-full text-white/85">
            <X className="relative z-10 h-5 w-5" />
          </button>
        </div>
        <label className="relative mb-3 hidden h-auto items-center rounded-lg border border-white/10 lg:flex">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-white/35" />
          <input value={settingsQuery} onChange={(event) => setSettingsQuery(event.target.value)} placeholder={tx('Search')} aria-label={tx('Search settings')} className="h-8 w-full rounded-lg bg-transparent pl-8 pr-2 text-[13px] text-white outline-none placeholder:text-white/35" />
        </label>
        <p className="hidden px-2.5 pb-1.5 text-[12px] text-white/40 lg:block">{tx('Settings')}</p>
        <div className="min-h-0 flex-1 overflow-y-auto lg:space-y-0.5">
          {visibleNav.map((item) => (
            <button key={item.id} type="button" onClick={() => { setSettingsSection(item.id); setMobileMenu(false) }} className={cn('flex w-full items-center gap-3 border-b border-white/[0.06] py-3.5 text-left text-[15px] text-white/80 lg:h-8 lg:gap-2.5 lg:rounded-lg lg:border-0 lg:px-2.5 lg:py-0 lg:text-[13px] lg:text-white/70 lg:hover:bg-white/[0.05] lg:hover:text-white', !mobileSectionIds.includes(item.id) && 'hidden lg:flex', settingsSection === item.id && 'lg:bg-[#3a3a38] lg:text-white')}>
              <item.icon className="h-[18px] w-[18px] shrink-0 text-white/55 lg:h-3.5 lg:w-3.5" />
              <span className="flex-1">{tx(item.label)}</span>
              <ChevronRight className="h-4 w-4 text-white/35 lg:hidden" />
            </button>
          ))}
          {menuNav.length === 0 && <p className="px-2.5 py-2 text-[12px] text-white/35">{tx('No matching setting.')}</p>}
        </div>
      </aside>
      <div ref={settingsBodyRef} className={cn('relative min-h-0 min-w-0 flex-1 overflow-y-auto bg-[#1c1c1c] px-5 pb-10 pt-0 text-white lg:bg-[#2a2a2a] lg:px-8 lg:pb-8 lg:pr-14 lg:pt-4', mobileMenu && 'hidden lg:block')}>
        <div className="sticky top-0 z-10 -mx-5 mb-5 flex items-center bg-[#1c1c1c] px-5 pb-3 pt-[max(1rem,env(safe-area-inset-top))] lg:hidden">
          <button type="button" onClick={() => setMobileMenu(true)} aria-label={tx('Back to settings')} className="grid h-11 w-11 place-items-center rounded-full border border-white/15 text-white/80">
            <ChevronLeft className="h-5 w-5" />
          </button>
          <h2 className="flex-1 text-center text-[17px] font-semibold">{tx(sectionTitle)}</h2>
          <span className="h-11 w-11" />
        </div>
        <button type="button" onClick={() => onClose?.()} aria-label={tx('Close settings')} className="absolute right-3 top-3 hidden h-8 w-8 place-items-center rounded-lg text-white/55 hover:bg-white/10 hover:text-white lg:grid">
          <X className="h-4 w-4" />
        </button>
        {settingsSection === 'general' && (
          <div className="max-w-[680px]">
            <h2 className="text-[17px] font-semibold tracking-[-0.02em]">{tx('Appearance')}</h2>
            <div className="mt-3">
              <SettingsRow label="Theme">
                <div className="inline-flex rounded-lg bg-[#2c2c2a] p-0.5">
                  {([['system', Monitor], ['light', Sun], ['dark', Moon]] as const).map(([id, Icon]) => (
                    <button key={id} type="button" aria-label={`${id} theme`} onClick={() => patchAppearance({ theme: id })} className={cn('grid h-7 w-8 place-items-center rounded-md text-white/50', appearance.theme === id && 'bg-[#3f3f3d] text-white')}>
                      <Icon className="h-3.5 w-3.5" />
                    </button>
                  ))}
                </div>
              </SettingsRow>
              <SettingsRow label="Chat font">
                <SettingsPick value={appearance.font} onChange={(font) => patchAppearance({ font })} options={['Poppins', 'Inter', 'System']} />
              </SettingsRow>
              <SettingsRow label="Transcript text size" hint="Size of the conversation transcript text.">
                <span className="lg:hidden"><SettingsPick value={appearance.textSize} onChange={(textSize) => patchAppearance({ textSize: textSize as AppearancePrefs['textSize'] })} options={['Small', 'Medium', 'Large']} /></span>
                <span className="hidden lg:inline-flex"><SettingsChoice options={['Small', 'Medium', 'Large']} value={appearance.textSize} onChange={(textSize) => patchAppearance({ textSize: textSize as AppearancePrefs['textSize'] })} /></span>
              </SettingsRow>
              <SettingsRow label="Transcript width" hint="Maximum width of the transcript and composer columns.">
                <span className="lg:hidden"><SettingsPick value={appearance.width} onChange={(width) => patchAppearance({ width: width as AppearancePrefs['width'] })} options={['Narrow', 'Medium', 'Wide']} /></span>
                <span className="hidden lg:inline-flex"><SettingsChoice options={['Narrow', 'Medium', 'Wide']} value={appearance.width} onChange={(width) => patchAppearance({ width: width as AppearancePrefs['width'] })} /></span>
              </SettingsRow>
              <SettingsRow label="Motion" hint="Reduce animation in streaming responses and other interface elements.">
                <span className="lg:hidden"><SettingsPick value={appearance.motion} onChange={(motion) => patchAppearance({ motion: motion as AppearancePrefs['motion'] })} options={['System', 'Reduced']} /></span>
                <span className="hidden lg:inline-flex"><SettingsChoice options={['System', 'Reduced']} value={appearance.motion} onChange={(motion) => patchAppearance({ motion: motion as AppearancePrefs['motion'] })} /></span>
              </SettingsRow>
            </div>
            <h3 className="mb-1 mt-8 text-[15px] font-semibold">{tx('Style')}</h3>
            <SettingsRow label="Language" hint="Changes interface labels and assistant replies; Arabic uses right-to-left layout.">
              <SettingsPick value={appearance.language} onChange={(language) => patchAppearance({ language })} options={['English', 'French', 'Arabic']} />
            </SettingsRow>
            <SettingsRow label="Zoom level">
              <SettingsPick value={appearance.zoom} onChange={(zoom) => patchAppearance({ zoom })} options={['90', '100', '110', '125']} />
            </SettingsRow>
            <h3 className="mb-1 mt-8 text-[15px] font-semibold">{tx('Notifications')}</h3>
            {([
              ['responseAlerts', 'Response completions', 'Desktop alerts when Seltra finishes a response.'],
              ['mentionAlerts', 'Mentions and replies', 'Email alert preferences for mentions and replies.'],
              ['commentAlerts', 'Comments on your artifacts', 'Email alert preferences for comments.'],
              ['shareAlerts', 'Artifacts shared with you', 'Email alert preferences for shared items.'],
            ] as const).map(([key, label, hint]) => (
              <SettingsRow key={key} label={label} hint={hint}>
                <SettingsSwitch label={label} on={appearance[key]} onClick={() => patchAppearance({ [key]: !appearance[key] })} />
              </SettingsRow>
            ))}
          </div>
        )}

        {settingsSection === 'account' && (
          <div className="max-w-3xl">
            <h2 className="text-[17px] font-semibold tracking-[-0.02em]">{tx('Profile')}</h2>
            <div className="mt-3 flex items-center justify-between gap-4 border-b border-white/10 py-3 text-[14px] lg:text-[13px]">
              <span className="shrink-0">{tx('Full name')}</span>
              <input value={fullName} onChange={(event) => setFullName(event.target.value)} onBlur={() => void saveDisplayName()} className="h-10 w-[min(220px,58%)] rounded-lg border border-white/10 bg-[#141414] px-3 text-right text-[14px] text-white outline-none focus:ring-1 focus:ring-[#1f8f4a] lg:h-8 lg:text-left lg:text-[13px]" />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 py-3 text-[14px] lg:text-[13px]">
              <span className="min-w-0 flex-1">{tx('What best describes your work?')}</span>
              <SettingsPick value={workLabel} onChange={(value) => { setWorkLabel(value); void persistDashboardPreferences({ workLabel: value }) }} options={['Founder', 'Store operator', 'Marketer', 'Developer', 'Other']} />
            </div>
            <h3 className="pb-1 pt-5 text-[14px] font-semibold">{tx('Account')}</h3>
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 py-3.5 text-[14px] lg:text-[13px]">
              <span className="min-w-0">{tx('Log out of all devices')}</span>
              <button type="button" onClick={() => {
                if (!window.confirm('Log out all active sessions? You will need to sign in again.')) return
                void apiFetch('/api/v5/auth/sessions', { method: 'DELETE' }).then(({ error }) => {
                  if (error) { toast.error(`Could not log out all sessions: ${error}`); return }
                  clearAuth()
                  router.push('/auth')
                })
              }} className="h-9 rounded-lg bg-[#1f8f4a] px-4 text-[13px] text-white hover:bg-[#187a3e]">{tx('Log out')}</button>
            </div>
            <div className="hidden items-center justify-between gap-4 border-b border-white/10 py-3 text-[13px] lg:flex">
              <span>{tx('Organization ID')}</span>
              <button type="button" onClick={() => { if (!orgId) return; void navigator.clipboard.writeText(orgId); toast.success('Organization ID copied') }} className="inline-flex items-center gap-2 font-mono text-[12px] text-white/70">
                {orgId || tx('Not available')}
                <Copy className="h-3.5 w-3.5" />
              </button>
            </div>
            <section className="mt-5 overflow-hidden rounded-xl border border-white/10">
              <div className="flex items-start justify-between gap-3 px-4 py-3">
                <div>
                  <h3 className="text-[14px] font-semibold">{tx('Active sessions')}</h3>
                  <p className="text-[12px] text-white/45">{tx('Devices currently signed in to your account.')}</p>
                </div>
                <span className="text-[12px] text-white/45">{sessionsLoading ? tx('Loading…') : `${sessions.length} ${tx(sessions.length === 1 ? 'session' : 'sessions')}`}</span>
              </div>
              <div className="hidden grid-cols-[1.3fr_.8fr_.7fr_.7fr] gap-3 border-y border-white/10 bg-black/20 px-4 py-2 text-[12px] text-white/45 lg:grid">
                <span>{tx('Device')}</span><span>{tx('Location')}</span><span>{tx('Created')}</span><span>{tx('Updated')}</span>
              </div>
              <div className="border-y border-white/10 px-4 py-2 text-[13px] text-white/45 lg:hidden">{tx('Device')}</div>
              {sessionsLoading ? (
                <SkelGroup label={tx('Loading sessions…')} className="divide-y divide-white/[0.06]">
                  {[0, 1, 2].map((row) => (
                    <div key={row} className="grid grid-cols-1 gap-3 px-4 py-3.5 lg:grid-cols-[1.3fr_.8fr_.7fr_.7fr] lg:items-center">
                      <div className="flex items-center gap-3"><Skel className="h-8 w-8 rounded-lg" /><div className="space-y-2"><Skel className="h-3 w-32" /><Skel className="h-2.5 w-16" /></div></div>
                      <Skel className="hidden h-3 w-24 lg:block" /><Skel className="hidden h-3 w-28 lg:block" /><Skel className="hidden h-3 w-28 lg:block" />
                    </div>
                  ))}
                </SkelGroup>
              ) : sessions.map((session) => {
                const parts = sessionDeviceParts(session.userAgent)
                const DeviceIcon = parts.mobile ? Smartphone : /Mac/i.test(parts.os) ? Laptop : Monitor
                return (
                <div key={session.id} className="border-b border-white/5 last:border-0">
                <div className="flex items-center gap-3 px-4 py-3 lg:hidden">
                  <span className="grid h-10 w-10 place-items-center rounded-xl bg-[#14532d] text-[#86efac]"><DeviceIcon className="h-4 w-4" /></span>
                  <span className="min-w-0">
                    <span className="flex items-center gap-2 text-[14px] font-medium">
                      {session.current && !session.userAgent ? device.os : parts.os}
                      {session.current && <span className="rounded-md bg-[#14532d] px-1.5 py-0.5 text-[11px] font-medium text-[#86efac]">{tx('This device')}</span>}
                    </span>
                    <span className="mt-0.5 block text-[13px] text-white/45">{session.current && !session.userAgent ? device.browser : parts.browser}</span>
                  </span>
                </div>
                <div className="hidden grid-cols-[1.3fr_.8fr_.7fr_.7fr] items-center gap-3 px-4 py-3 text-[12px] lg:grid">
                  <div className="flex items-center gap-2.5">
                    <span className="grid h-8 w-8 place-items-center rounded-lg bg-[#14532d] text-[#86efac]"><Laptop className="h-4 w-4" /></span>
                    <span className="min-w-0">
                      <span className="block truncate font-medium">{session.current && !session.userAgent ? `${device.os} · ${device.browser}` : sessionDeviceLabel(session.userAgent)} {session.current && <span className="ml-1 rounded bg-[#14532d] px-1.5 py-0.5 text-[10px] font-medium text-[#86efac]">{tx('This device')}</span>}</span>
                      <button type="button" onClick={() => {
                        if (session.current) {
                          void apiFetch('/api/v5/auth/logout', { method: 'DELETE' }).then(({ error }) => {
                            if (error) { toast.error(`Could not log out: ${error}`); return }
                            clearAuth()
                            router.push('/auth')
                          })
                          return
                        }
                        void apiFetch(`/api/v5/auth/sessions/${encodeURIComponent(session.id)}`, { method: 'DELETE' }).then(({ error }) => {
                          if (error) { toast.error(`Could not revoke session: ${error}`); return }
                          onSessionsUpdated(sessions.filter((item) => item.id !== session.id))
                          toast.success('Session revoked')
                        })
                      }} className="text-left text-[11px] text-white/45 hover:text-white">{tx(session.current ? 'Log out' : 'Revoke session')}</button>
                    </span>
                  </div>
                  <span className="text-white/50">{session.location || 'Unknown location'}</span>
                  <span className="text-white/70">{new Date(session.createdAt).toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })}</span>
                  <span className="text-white/70">{new Date(session.updatedAt).toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })}</span>
                </div>
                </div>
              )})}
              {!sessionsLoading && sessions.length === 0 && <p className="px-4 py-3 text-[12px] text-white/45">{tx('No active sessions are available.')}</p>}
              <div className="flex items-center justify-between border-t border-white/10 px-4 py-2 text-[11px] text-white/35">
                <span>{tx('Session details are cached at sign-in.')}</span>
                <span>{tx('Times follow your device.')}</span>
              </div>
            </section>
          </div>
        )}

        {settingsSection === 'workflow' && (
          <div className="max-w-3xl">
            <h2 className="hidden text-[17px] font-semibold tracking-[-0.02em] lg:block">{tx('Notification')}</h2>
            <div className="mt-3 flex items-center justify-between gap-4 border-b border-white/10 py-3">
              <div>
                <div className="text-[13px]">{tx('Enable Notification')}</div>
                <p className="max-w-xl text-[12px] leading-snug text-white/40">{tx('Show a desktop notification when a build finishes while this tab is in the background. Browser permission is required.')}</p>
                {notifyChat && notificationPermission() === 'denied' && <p className="mt-1 max-w-xl text-[12px] leading-snug text-amber-300/80">{tx('Your browser is blocking notifications for this site. Allow them from the lock icon in the address bar.')}</p>}
              </div>
              <SettingsSwitch label="Enable notification" on={notifyChat && notificationPermission() === 'granted'} onClick={() => {
                void (async () => {
                  const turningOn = !(notifyChat && notificationPermission() === 'granted')
                  if (turningOn) {
                    if (notificationPermission() === 'unsupported') { toast.error('This browser does not support desktop notifications.'); return }
                    if (notificationPermission() === 'denied') { toast.error('Notifications are blocked for this site. Allow them from the lock icon in the address bar, then try again.'); return }
                    const permission = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission()
                    if (permission !== 'granted') { toast.error('Allow notifications in your browser to enable build alerts.'); return }
                  }
                  setNotifyChat(turningOn)
                  const saved = await persistDashboardPreferences({ notifyChat: turningOn })
                  if (turningOn && saved !== false) {
                    // Prove it works now, not on the next build.
                    const shown = await sendTestNotification()
                    if (shown) toast.success('Test notification sent. If you do not see it on your desktop, check that Windows or macOS notifications are allowed for your browser and that Do Not Disturb is off.', { duration: 9000 })
                    else toast.error('Notifications are on, but the browser could not show one. Check your browser and system notification settings.')
                  }
                })()
              }} />
            </div>
            <h3 className="pb-2 pt-5 text-[15px] font-semibold">{tx('Connectors')}</h3>
            <section aria-label="Connectors" className="mb-1 overflow-hidden rounded-xl border border-white/10">
              <div className="flex items-center gap-2 border-b border-white/10 px-3 py-3">
                <label className="mobile-glass relative min-w-0 flex-1 rounded-full border border-white/20 lg:rounded-lg">
                  <Search className="pointer-events-none absolute left-3 top-1/2 z-10 h-3.5 w-3.5 -translate-y-1/2 text-white/70 lg:text-white/35" />
                  <input value={connectorQuery} onChange={(event) => setConnectorQuery(event.target.value)} placeholder={tx('Search')} aria-label={tx('Search')} className="relative z-10 h-9 w-full bg-transparent pl-8 pr-2 text-[13px] text-white outline-none placeholder:text-white/70 lg:rounded-lg lg:placeholder:text-white/35" />
                </label>
              </div>
              <div className="grid grid-cols-[1fr_auto] gap-3 bg-black/20 px-4 py-2 text-[12px] text-white/45 lg:grid-cols-[1.3fr_.8fr_.7fr]">
                <span>{tx('Connector')}</span><span className="hidden lg:block">{tx('Type')}</span><span>{tx('Status')}</span>
              </div>
              {shownConnectors.map((connector) => {
                const enabled = !disabledConnectorKeys.includes(connector.id)
                return (
                  <div key={connector.id} className="grid grid-cols-[1fr_auto] items-center gap-3 border-t border-white/5 px-4 py-3 text-[13px] lg:grid-cols-[1.3fr_.8fr_.7fr] lg:text-[12px]">
                    <span className="flex min-w-0 items-center gap-2.5">
                      <ConnectorLogo name={connector.name} />
                      <span className="min-w-0">
                        <span className="block truncate font-medium text-white/80">{connector.name}</span>
                        {connector.scope && <span className="block truncate text-[10px] text-white/35">{connector.scope}</span>}
                      </span>
                    </span>
                    <span className="hidden text-white/50 lg:block">{connector.type}</span>
                    <span className="flex items-center justify-between gap-2">
                      <span className={enabled ? 'text-emerald-300' : 'text-white/45'}>{tx(enabled ? 'Connected' : 'Off')}</span>
                      <SettingsSwitch
                        label={`${enabled ? 'Disable' : 'Enable'} ${connector.name}`}
                        on={enabled}
                        onClick={() => void toggleConnector(connector)}
                        disabled={savingConnector !== ''}
                      />
                    </span>
                  </div>
                )
              })}
              {shownConnectors.length === 0 && (
                <p className="px-4 py-4 text-[12px] text-white/45">
                  {tx(activeStore ? 'Integrated services for this store will appear here.' : 'Select a store to view its connectors.')}
                </p>
              )}
            </section>
            <h3 className="pb-2 pt-5 text-[14px] font-semibold">{tx('Workspace')}</h3>
            <section className="rounded-xl border border-white/10 p-4">
              <h4 className="text-[14px] font-semibold">{tx('Workspace Details')}</h4>
              <div className="mt-3 grid gap-3 lg:grid-cols-2">
                <label className="grid gap-1 text-[13px] text-white">{tx('Store name')}
                  <input value={name} onChange={(event) => setName(event.target.value)} placeholder={tx('Store name')} className={fieldClass} style={{ color: '#fff', WebkitTextFillColor: '#fff' }} />
                </label>
                <label className="grid gap-1 text-[13px] text-white">{tx('Business type')}
                  <input value={businessType} onChange={(event) => setBusinessType(event.target.value)} placeholder={tx('Business type')} className={fieldClass} style={{ color: '#fff', WebkitTextFillColor: '#fff' }} />
                </label>
                <label className="grid gap-1 text-[13px]">{tx('Language')}
                  <select value={language} onChange={(event) => setLanguage(event.target.value)} className={fieldClass}>
                    {['English', 'French', 'Arabic'].map((item) => <option key={item}>{item}</option>)}
                  </select>
                </label>
                <label className="grid gap-1 text-[13px]">{tx('Region')}
                  <select value={region} onChange={(event) => setRegion(event.target.value)} className={fieldClass}>
                    {['Africa', 'EU', 'USA'].map((item) => <option key={item}>{item}</option>)}
                  </select>
                </label>
                <label className="grid gap-1 text-[13px] text-white">{tx('Country')}
                  <input value={country} onChange={(event) => setCountry(event.target.value)} placeholder={tx('Country')} className={fieldClass} style={{ color: '#fff', WebkitTextFillColor: '#fff' }} />
                </label>
                {stores.filter((other) => other.id !== activeStore?.id && other.payoutAccount && other.payoutProviderCode).length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 text-[12px] text-white/55 lg:col-span-2">
                    <span>{tx('Payout details belong to each store. Reuse one from another store:')}</span>
                    {stores.filter((other) => other.id !== activeStore?.id && other.payoutAccount && other.payoutProviderCode).map((other) => (
                      <button key={other.id} type="button" onClick={() => setPayout({ method: other.payoutMethod ?? 'mobile_money', account: other.payoutAccount ?? '', providerCode: other.payoutProviderCode ?? '1', accountName: '' })} className="rounded-md border border-white/15 px-2 py-1 text-white/80 hover:bg-white/5">{other.name}</button>
                    ))}
                  </div>
                )}
                <label className="grid gap-1 text-[13px]">{tx('Payout method')}
                  <select value={payout.method} onChange={(event) => setPayout((current) => ({ ...current, method: event.target.value, providerCode: event.target.value === 'bank' ? bankChoices[0].code : GHANA_TELCOS[0].code, accountName: '' }))} className={fieldClass}>
                    <option value="mobile_money">{tx('Mobile money')}</option>
                    <option value="bank">{tx('Bank transfer')}</option>
                  </select>
                </label>
                <label className="grid gap-1 text-[13px]">{tx('Provider / bank')}
                  <select value={payout.providerCode} onChange={(event) => setPayout((current) => ({ ...current, providerCode: event.target.value, accountName: '' }))} className={fieldClass}>
                    {payoutOptions.map((item) => <option key={item.code} value={item.code}>{item.label}</option>)}
                  </select>
                </label>
                <label className="grid gap-1 text-[13px] text-white">{tx(payout.method === 'bank' ? 'Bank account number' : 'MoMo number')}
                  <input value={payout.account} onChange={(event) => setPayout((current) => ({ ...current, account: event.target.value }))} inputMode="numeric" placeholder={tx(payout.method === 'bank' ? 'Account number' : 'MoMo number')} className={fieldClass} style={{ color: '#fff', WebkitTextFillColor: '#fff' }} />
                  <span className={`text-right text-[11px] ${payoutError ? 'text-red-400' : 'text-[#3ddc84]'}`}>{payoutError || (payout.accountName ? `${tx('Verified')} ${payout.accountName}` : tx('Verify on save'))}</span>
                </label>
                <label className="grid gap-1 text-[13px] text-white lg:col-span-2">{tx('Target audience')}
                  <textarea value={targetAudience} onChange={(event) => setTargetAudience(event.target.value)} rows={3} placeholder={tx('Who you sell to')} className={`${fieldClass} h-auto py-2`} style={{ color: '#fff', WebkitTextFillColor: '#fff' }} />
                </label>
              </div>
              <p className="mt-3 text-[12px] text-white/40">{tx('Changing payout details will require phone OTP verification before disbursement.')}</p>
              <button type="button" onClick={() => void saveAccount()} disabled={saving} className="mt-4 h-11 w-full rounded-xl bg-[#1f8f4a] text-[14px] text-white hover:bg-[#187a3e] disabled:opacity-50 lg:h-8 lg:w-auto lg:rounded-lg lg:px-3 lg:text-[13px]">{tx(saving ? 'Saving...' : 'Save')}</button>
            </section>
            <DeliveryPricingCard store={activeStore} onStoreUpdated={onStoreUpdated} />
          </div>
        )}

        {settingsSection === 'agent' && (
          <BuildAgentPermissionsPanel api={coreSettingsApi} />
        )}

        {settingsSection === 'analytics' && <SiteAnalyticsSettings store={activeStore} />}

        {settingsSection === 'advanced' && (
          <AdvancedBuildSettingsPanel api={coreSettingsApi} />
        )}

        {settingsSection === 'privacy' && (
          <div className="max-w-3xl">
            <h2 className="hidden border-b border-white/10 pb-3 text-[17px] font-semibold tracking-[-0.02em] lg:block">{tx('Privacy')}</h2>
            {([
              ['protect', 'How we protect your data', [
                'Passwords are stored as hashes. Sign-in uses a one-time code sent to your inbox, and payout details stay on the merchant account that owns the store.',
                'You have control over your conversation data and can change your preferences any time.',
                'When you request account deletion, Seltra Company Limited deletes your account and blocks future sign-in.',
                'Seltra Company Limited does not sell your data to third parties.',
              ]],
              ['use', 'How we use your data', [
                'Your name, store, orders, and customers are used to run this workspace. Product emails are optional, and the unsubscribe link in those emails stops them.',
                'We use your chats and coding sessions to train and improve our AI agents and models. This is on by default and helps make Seltra more helpful and accurate for everyone, and our safeguards against harmful outputs stronger. Seltra Pro members can turn it off in this section at any time.',
                'Seltra Company Limited may use your email for account verification, billing, and Seltra-led communications and marketing (for example, emails sharing new product offerings and features).',
                'Seltra Company Limited may conduct aggregated, anonymized analysis of data to understand how people use Seltra.',
                "Seltra Company Limited may offer additional features that enable us to collect and use more of your data. You'll always be in control and can turn off these features in your account settings.",
              ]],
            ] as const).map(([id, label, body]) => (
              <div key={id} className="border-b border-white/10">
                <button type="button" onClick={() => setPrivacyOpen((current) => current === id ? null : id)} className="flex w-full items-center justify-between py-3 text-left text-[13px]">
                  {tx(label)}
                  <ChevronRight className={cn('h-4 w-4 text-white/40 transition-transform', privacyOpen === id && 'rotate-90')} />
                </button>
                {privacyOpen === id && (
                  <ul className="list-disc space-y-2 pb-4 pl-5 text-[12px] leading-relaxed text-white/50">
                    {body.map((point) => <li key={point}>{tx(point)}</li>)}
                  </ul>
                )}
              </div>
            ))}
            <section className="settings-privacy-consent mt-5 border-t border-white/10 pt-5">
              <div className="flex items-center justify-between gap-6 py-2">
                <div className="min-w-0">
                  <h3 className="text-[14px] font-medium">{tx('Help improve our AI agents and models')}</h3>
                  <p className="mt-1 max-w-2xl text-[13px] leading-relaxed text-white/50">
                    {tx('Allow the use of your chats and coding sessions to train and improve Seltra Company Limited AI agents and models.')}{' '}
                    <a href="/privacy" className="underline underline-offset-2 hover:text-foreground">{tx('Learn more.')}</a>
                  </p>
                  {!canOptOutOfAiTraining && (
                    <p className="mt-2 max-w-2xl text-[12px] leading-relaxed text-white/40">{tx('This stays on for the Free plan. Upgrade to Seltra Pro to turn it off.')}</p>
                  )}
                </div>
                <SettingsSwitch
                  label="Help improve our AI models"
                  on={allowAiTraining}
                  disabled={!canOptOutOfAiTraining}
                  onClick={() => {
                    if (!canOptOutOfAiTraining) return
                    const next = !allowAiTraining
                    setAllowAiTraining(next)
                    void persistDashboardPreferences({ privacy: { allowAiTraining: next } })
                  }}
                />
              </div>
            </section>
          </div>
        )}

        {settingsSection === 'danger' && (
          <div className="max-w-3xl">
            <h2 className="hidden border-b border-white/10 pb-3 text-[17px] font-semibold tracking-[-0.02em] lg:block">{tx('Danger zone')}</h2>
            <div className="flex flex-col items-start gap-3 border-b border-white/10 py-3 lg:flex-row lg:items-center lg:justify-between lg:gap-6">
              <div className="min-w-0">
                <div className="text-[15px] lg:text-[13px]">{tx('Reset Everything')}</div>
                <p className="mt-1 max-w-md text-[13px] leading-relaxed text-white/45 lg:text-[12px]">{tx('Resets dashboard preferences for your account. Stores, orders, Core permissions, and your account stay in place.')}</p>
              </div>
              <button type="button" onClick={() => {
                if (!window.confirm('Reset settings saved for your account? Stores and orders will stay.')) return
                const reset = { appearance: DEFAULT_APPEARANCE, workLabel: 'Other', notifyChat: false }
                setAppearance(DEFAULT_APPEARANCE)
                setWorkLabel('Other')
                setNotifyChat(false)
                void persistDashboardPreferences(reset).then((saved) => {
                  if (saved) toast.success('Dashboard preferences reset')
                })
              }} className={dangerActionButtonClass}>{tx('Reset')}</button>
            </div>
            <div className="flex flex-col items-start gap-3 border-b border-white/10 py-3 lg:flex-row lg:items-center lg:justify-between lg:gap-6">
              <div className="min-w-0">
                <div className="text-[15px] lg:text-[13px]">{tx('Delete your account')}</div>
                <p className="mt-1 max-w-md text-[13px] leading-relaxed text-white/45 lg:text-[12px]">{tx('Deletes your account and signs out all devices. Your stores and orders are retained.')}</p>
              </div>
              <button type="button" onClick={() => void deleteAccount()} disabled={deletingAccount} className={dangerActionButtonClass}>
                {tx(deletingAccount ? 'Deleting…' : 'Delete')}
              </button>
            </div>
          </div>
        )}

        {settingsSection === 'billing' && (
          <div className="max-w-3xl">
            <div className="flex flex-col items-start gap-3 lg:flex-row lg:items-start lg:justify-between lg:gap-4">
              <div className="min-w-0">
                <h2 className="text-[17px] font-semibold tracking-[-0.02em]">{tx('Billing')}</h2>
                <p className="mt-1 text-[14px] text-white/55 lg:text-[13px] lg:text-white/45">{tx('Plan, credits, and billing controls for your Seltra workspace.')}</p>
              </div>
              {plan !== 'premium' && <button type="button" onClick={onUpgradePro} className="h-10 shrink-0 rounded-lg bg-[#1f8f4a] px-4 text-[14px] font-medium text-white hover:bg-[#187a3e] lg:h-8 lg:px-3 lg:text-[13px]">{tx('Upgrade to Pro')}</button>}
            </div>
            <BillingStatusCard api={apiFetch} onUpgrade={onUpgradePro} refreshKey={plan} />
            <section className="settings-billing-panel mt-4 rounded-xl border border-white/10 bg-[#181918] p-4 sm:p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="text-[15px] font-semibold text-white">{tx(plan === 'premium' ? 'Premium Plan' : 'Free Plan')}</h3>
                  <p className="mt-1 text-[13px] text-white/50">{tx('Your current credit allowance and plan usage.')}</p>
                </div>
              </div>
              <div className="mt-3 inline-flex rounded-full border border-[#1f8f4a]/40 bg-[#14532d]/30 px-2.5 py-1 text-[12px] font-medium text-[#86efac]">
                {credits ? `${credits.limit.toLocaleString()} ${tx(credits.period === 'month' ? 'credits / month' : 'credits / day')}${credits.monthlyCap ? ` · ${credits.monthlyRemaining ?? credits.monthlyCap} ${tx('more after today, this month')}` : ''}` : tx('Credit allowance unavailable')}
              </div>
              <div className="mt-4 grid grid-cols-2 gap-2.5 lg:grid-cols-3">
                {([
                  ['Used', credits ? creditsUsed(credits).toLocaleString() : '—'],
                  // What can still be spent (a top-up can lift it above the daily or monthly limit shown above).
                  ['Left', credits ? creditsLeft(credits).toLocaleString() : '—'],
                  ['Resets', credits ? new Date(credits.resetsAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '—'],
                ] as const).map(([label, value]) => (
                  <div key={label} className={cn('settings-billing-card rounded-lg border border-white/10 bg-[#202120] px-3.5 py-3', label === 'Resets' && 'col-span-2 lg:col-span-1')}>
                    <div className="text-[10px] font-medium uppercase tracking-[0.06em] text-white/40">{tx(label)}</div>
                    <div className="mt-2 text-[15px] font-semibold leading-none text-white">{value}</div>
                  </div>
                ))}
              </div>
              {credits?.held ? <p className="mt-2.5 text-[12px] leading-5 text-white/55">{credits.held.toLocaleString()} {tx('of what is left is set aside for the build running now. You only pay for what it uses.')}</p> : null}
              <div className="mt-3 grid grid-cols-2 gap-2.5">
                {([
                  { name: 'Free Plan', price: '$0', current: plan === 'free' },
                  { name: 'Pro Plan', price: '$15', current: plan === 'premium' },
                ] as const).map((tier) => (
                  <div key={tier.name} className={cn('settings-billing-card min-h-[82px] rounded-lg border bg-[#202120] px-3.5 py-3', tier.current ? 'settings-billing-card-current border-[#30A66F]' : 'border-white/10')}>
                    <div className="flex flex-wrap items-start justify-between gap-1.5">
                      <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-white/60">{tx(tier.name)}</div>
                      {tier.current && <span className="whitespace-nowrap rounded-full bg-[#14532d]/70 px-2 py-1 text-[10px] font-medium text-[#86efac]">{tx('Your current tier')}</span>}
                    </div>
                    <div className="mt-3 text-[18px] font-semibold leading-none text-white">{tier.price}<span className="ml-1 text-[11px] font-normal text-white/45">/ {tx('month')}</span></div>
                  </div>
                ))}
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2.5">
                {([
                  ['Stores used', `${stores.length}/${planCaps.maxStores}`],
                  ['Products in this store', productCount === null ? '…' : `${productCount} of ${planCaps.maxProductsPerStore}`],
                ] as const).map(([label, value]) => (
                  <div key={label} className="settings-billing-card rounded-lg border border-white/10 bg-[#202120] px-3.5 py-3">
                    <div className="text-[10px] font-medium uppercase tracking-[0.06em] text-white/40">{tx(label)}</div>
                    <div className="mt-2 text-[15px] font-semibold leading-none text-white">{value}</div>
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}

        {settingsSection === 'domain' && (
          <div className="settings-domain rounded-2xl border border-white/10 bg-[#181918] p-4 sm:p-5">
            <h2 className="mb-4 hidden text-[17px] font-semibold tracking-[-0.02em] lg:block">{tx('Domain')}</h2>
            <section className="settings-domain-panel border-b border-white/10 pb-4">
              <h3 className="text-sm font-semibold">{tx('Your Seltra subdomain')}</h3>
              <p className="mt-1 text-sm text-muted-foreground">{tx('Every store gets a free, permanent subdomain the moment it launches.')}</p>
              {activeStore ? (
                <div className="settings-domain-empty mt-4 flex min-h-[88px] flex-col items-stretch justify-between gap-3 sm:flex-row sm:items-center rounded-lg border border-dashed border-border bg-[#101111] px-4 py-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <img src={DASH_ICONS.store} alt="" className="h-12 w-12 flex-shrink-0 object-contain" />
                    {domainPublished ? <a
                      href={storefrontUrl(activeStore)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-w-0 break-all font-mono text-sm text-primary hover:underline sm:truncate"
                    >
                      {activeStore.slug}.{ROOT_DOMAIN}
                    </a> : <button type="button" onClick={() => setPublishPromptOpen(true)} className="min-w-0 break-all text-left font-mono text-sm text-primary hover:underline sm:truncate" title={tx('Not published yet')}>
                      {activeStore.slug}.{ROOT_DOMAIN}
                    </button>}
                  </div>
                  <div className="flex flex-shrink-0 items-center justify-end gap-1.5">
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-8 w-8 rounded-full p-0 text-muted-foreground hover:text-foreground max-lg:h-10 max-lg:w-10"
                      onClick={() => { setDomainSlug(activeStore.slug); setDomainError(''); setEditDomainOpen(true) }}
                      aria-label={tx('Edit subdomain')}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="rounded-full"
                      onClick={() => {
                        void navigator.clipboard.writeText(storefrontUrl(activeStore))
                        toast.success('Subdomain copied')
                      }}
                    >
                      <Copy className="h-3.5 w-3.5" /> {tx('Copy')}
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="settings-domain-empty mt-4 grid min-h-[180px] place-items-center rounded-xl border border-dashed border-white/10 bg-[#141414] p-6 text-center">
                  <div>
                    <img src={DASH_ICONS.store} alt="" className="mx-auto h-14 w-14 object-contain" />
                    <p className="mt-3 max-w-[220px] text-[14px] leading-relaxed text-white/70">{tx('Create a store to get your subdomain.')}</p>
                  </div>
                </div>
              )}
            </section>

            <CustomDomainsPanel api={apiFetch} isPro={plan === 'premium'} stores={stores.filter((s): s is typeof s & { id: string } => Boolean(s.id))} activeStoreId={activeStore?.id} userEmail={user?.email} onUpgradePro={onUpgradePro} />
            {publishPromptOpen && activeStore && (
              <div className="fixed inset-0 z-[80] grid place-items-center bg-black/60 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label={tx('Publish your store')} onMouseDown={(event) => { if (event.target === event.currentTarget) setPublishPromptOpen(false) }}>
                <div className="w-full max-w-[380px] rounded-2xl border border-white/10 bg-[#1b1c1b] p-5 shadow-2xl">
                  <h3 className="text-[16px] font-semibold text-white">{tx('Publish your store first')}</h3>
                  <p className="mt-2 text-[13px] leading-relaxed text-white/60"><span className="font-mono text-white/80">{activeStore.slug}.{ROOT_DOMAIN}</span> {tx('goes live as soon as you publish. Ready to publish now?')}</p>
                  <div className="mt-5 flex justify-end gap-2">
                    <Button variant="ghost" className="h-9 rounded-lg text-white/70 hover:bg-white/10 hover:text-white" onClick={() => setPublishPromptOpen(false)}>{tx('Not yet')}</Button>
                    <Button className="h-9 rounded-lg bg-[#16a34a] text-white hover:bg-[#15803d]" onClick={() => { setPublishPromptOpen(false); window.dispatchEvent(new CustomEvent('seltra:request-publish', { detail: { storeId: activeStore.id, store: activeStore } })) }}>{tx('Publish')}</Button>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {settingsSection === 'help' && (
          <div className="grid gap-4 md:grid-cols-2">
            {[
              ['Launch support', 'Store setup, products, storefront polish, and checkout readiness.'],
              ['Payments', 'Moolre, Paystack, ledger, payout, and failed payment help.'],
              ['Domains', 'Buying, connecting, and transferring custom domains.'],
              ['Security', 'Login, account access, and sensitive business setting changes.'],
            ].map(([heading, body]) => (
              <section key={heading} className="rounded-2xl border border-border bg-card/40 p-5">
                <HelpCircle className="h-5 w-5 text-primary" />
                <h2 className="mt-3 text-sm font-semibold">{tx(heading)}</h2>
                  <p className="mt-1 text-sm text-muted-foreground">{tx(body)}</p>
                  <Button variant="outline" className="mt-4 rounded-full" onClick={() => { window.location.href = `mailto:seltra.commerce@gmail.com?subject=${encodeURIComponent(`Seltra support: ${heading}`)}` }}>{tx('Contact support')}</Button>
              </section>
            ))}
          </div>
        )}
      </div>

      {editDomainOpen && activeStore && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 px-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-border bg-card p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="text-lg font-semibold">{tx('Change subdomain')}</h2>
                <p className="mt-1 text-sm text-muted-foreground">{tx('Your products, orders, and settings stay exactly the same — only the link changes.')}</p>
              </div>
              <button
                type="button"
                onClick={() => { setEditDomainOpen(false); setDomainSlug(activeStore.slug); setDomainError('') }}
                className="rounded-xl p-1 text-muted-foreground hover:bg-muted hover:text-foreground max-lg:p-2.5"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <label className="mt-5 grid gap-1.5 text-sm">{tx('Subdomain')}
              <div className="flex items-center gap-1.5 rounded-xl border border-border bg-background px-3 py-2 focus-within:ring-2 focus-within:ring-ring">
                <input
                  value={domainSlug}
                  onChange={(e) => { setDomainSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '')); setDomainError('') }}
                  className="min-w-0 flex-1 bg-transparent font-mono text-sm outline-none"
                  placeholder={tx('your-store-name')}
                  maxLength={63}
                  autoFocus
                />
                <span className="flex-shrink-0 font-mono text-xs text-muted-foreground">.{ROOT_DOMAIN}</span>
              </div>
            </label>
            {domainError ? (
              <p className="mt-2 text-xs text-red-500">{domainError}</p>
            ) : (
              <p className="mt-2 text-xs text-muted-foreground">{tx('Lowercase letters, numbers, and hyphens only. 3–63 characters.')}</p>
            )}

            <div className="mt-5 flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                className="rounded-full"
                onClick={() => { setEditDomainOpen(false); setDomainSlug(activeStore.slug); setDomainError('') }}
                disabled={savingDomain}
              >
                {tx('Cancel')}
              </Button>
              <Button
                type="button"
                className="rounded-full"
                onClick={() => void saveDomainSlug()}
                disabled={savingDomain || !domainSlug.trim() || domainSlug.trim().toLowerCase() === activeStore.slug}
              >
                {tx(savingDomain ? 'Saving…' : 'Save subdomain')}
              </Button>
            </div>
          </div>
        </div>
      )}

      </div>
    </div>
  )
}
