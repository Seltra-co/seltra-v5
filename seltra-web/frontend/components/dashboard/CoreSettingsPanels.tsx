'use client'

import { useCallback, useEffect, useState } from 'react'
import { LoaderCircle, RefreshCw, ShieldCheck } from 'lucide-react'
import { translateDashboardText, useDashboardLanguage } from '@/lib/dashboard-locale'
import { cn } from '@/lib/utils'

export type AgentToolConsent = 'ask' | 'always' | 'never'

export type CoreAgentTool = {
  name: string
  description: string
  isAllowedByDefault: boolean
  consent: AgentToolConsent
}

export type WebAdvancedSettings = {
  enableSandboxScriptExecution: boolean
  blockUnsafeNpmPackages: boolean
  autoApproveNonSchemaSql: boolean
}

export const CORE_AGENT_CONSENTS_KEY = 'seltra:core:agent-consents'
export const CORE_AGENT_TOOLS_CACHE_KEY = 'seltra:core:agent-tools-cache'
export const CORE_ADVANCED_SETTINGS_KEY = 'seltra:core:advanced-settings'

const DEFAULT_ADVANCED_SETTINGS: WebAdvancedSettings = {
  enableSandboxScriptExecution: true,
  blockUnsafeNpmPackages: true,
  autoApproveNonSchemaSql: true,
}

const DEFAULT_AGENT_TOOLS: CoreAgentTool[] = []

export type CoreSettingsApi = {
  isConnected: boolean
  getAgentTools: () => Promise<CoreAgentTool[]>
  setAgentToolConsent: (toolName: string, consent: AgentToolConsent) => Promise<void>
  getAdvancedSettings: () => Promise<WebAdvancedSettings>
  updateAdvancedSettings: (
    patch: Partial<WebAdvancedSettings>,
  ) => Promise<WebAdvancedSettings>
}

/** A tool description is a prompt for the model, often paragraphs long; the settings row only needs the first sentence. */
function oneLineToolDescription(description: string) {
  const flat = description.replace(/\s+/g, ' ').trim()
  const sentence = flat.match(/^.*?[.!?](?=\s|$)/)?.[0] ?? flat
  return sentence.length > 140 ? `${sentence.slice(0, 137).trimEnd()}…` : sentence
}

function messageOf(error: unknown) {
  return error instanceof Error ? error.message : 'Core settings could not be loaded.'
}

function readStoredObject<T>(key: string): T | null {
  try {
    const value = window.localStorage.getItem(key)
    return value ? JSON.parse(value) as T : null
  } catch {
    return null
  }
}

function storedAgentConsents() {
  return readStoredObject<Record<string, AgentToolConsent>>(CORE_AGENT_CONSENTS_KEY) ?? {}
}

function storedAgentTools() {
  return readStoredObject<CoreAgentTool[]>(CORE_AGENT_TOOLS_CACHE_KEY)
    ?.filter((tool) => typeof tool?.name === 'string')
}

function mergedTools(tools: CoreAgentTool[]) {
  const consents = storedAgentConsents()
  return tools.map((tool) => ({
    ...tool,
    consent: consents[tool.name] ?? tool.consent,
  }))
}

function saveAgentConsent(toolName: string, consent: AgentToolConsent) {
  const consents = storedAgentConsents()
  window.localStorage.setItem(
    CORE_AGENT_CONSENTS_KEY,
    JSON.stringify({ ...consents, [toolName]: consent }),
  )
  const cached = storedAgentTools() ?? DEFAULT_AGENT_TOOLS
  window.localStorage.setItem(
    CORE_AGENT_TOOLS_CACHE_KEY,
    JSON.stringify(cached.map((tool) => tool.name === toolName ? { ...tool, consent } : tool)),
  )
}

function storedAdvancedSettings() {
  return readStoredObject<Partial<WebAdvancedSettings>>(CORE_ADVANCED_SETTINGS_KEY)
}

function currentAdvancedSettings() {
  return { ...DEFAULT_ADVANCED_SETTINGS, ...storedAdvancedSettings() }
}

function PanelHeader({
  title,
  description,
  onRefresh,
  loading,
}: {
  title: string
  description: string
  onRefresh: () => void
  loading: boolean
}) {
  const language = useDashboardLanguage()
  return (
    <div className="flex items-start justify-between gap-4">
      <div>
        <h2 className="text-[17px] font-semibold tracking-[-0.02em]">{title}</h2>
        <p className="mt-1 max-w-2xl text-[13px] leading-relaxed text-white/45">{description}</p>
      </div>
      <button
        type="button"
        onClick={onRefresh}
        disabled={loading}
        aria-label={translateDashboardText('Refresh panel', language)}
        className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-white/55 hover:bg-white/10 hover:text-white disabled:opacity-40"
      >
        {loading ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
      </button>
    </div>
  )
}

function SettingsSwitch({
  label,
  checked,
  disabled,
  onChange,
}: {
  label: string
  checked: boolean
  disabled?: boolean
  onChange: () => void
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-label={label}
      aria-checked={checked}
      disabled={disabled}
      onClick={onChange}
      className={cn(
        'relative h-[22px] w-[38px] shrink-0 rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-40',
        checked ? 'bg-[#148754]' : 'bg-[#3a3a38]',
      )}
    >
      <span className={cn(
        'absolute top-[2px] h-[18px] w-[18px] rounded-full bg-white shadow-sm transition-all',
        checked ? 'left-[18px]' : 'left-[2px]',
      )} />
    </button>
  )
}

export function BuildAgentPermissionsPanel({ api }: { api: CoreSettingsApi }) {
  const language = useDashboardLanguage()
  const tx = (text: string) => translateDashboardText(text, language)
  const [tools, setTools] = useState<CoreAgentTool[]>(() => {
    if (typeof window === 'undefined') return DEFAULT_AGENT_TOOLS
    return mergedTools(storedAgentTools() ?? DEFAULT_AGENT_TOOLS)
  })
  const [loading, setLoading] = useState(api.isConnected)
  const [savingTool, setSavingTool] = useState('')
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')

  const loadTools = useCallback(async () => {
    if (!api.isConnected) {
      setTools(mergedTools(storedAgentTools() ?? DEFAULT_AGENT_TOOLS))
      setLoading(false)
      setError('')
      setStatus('')
      return
    }
    setLoading(true)
    setError('')
    setStatus('')
    try {
      const availableTools = await api.getAgentTools()
      const preferredConsents = storedAgentConsents()
      const nextTools = mergedTools(availableTools)
      setTools(nextTools)
      window.localStorage.setItem(CORE_AGENT_TOOLS_CACHE_KEY, JSON.stringify(nextTools))
      const consentUpdates = nextTools.filter((tool) =>
        preferredConsents[tool.name] && preferredConsents[tool.name] !== availableTools.find((current) => current.name === tool.name)?.consent,
      )
      for (const tool of consentUpdates) {
        await api.setAgentToolConsent(tool.name, tool.consent)
      }
    } catch (loadError) {
      setError(messageOf(loadError))
      setTools(mergedTools(storedAgentTools() ?? DEFAULT_AGENT_TOOLS))
    } finally {
      setLoading(false)
    }
  }, [api])

  useEffect(() => {
    void loadTools()
  }, [loadTools])

  const updateConsent = async (toolName: string, consent: AgentToolConsent) => {
    setSavingTool(toolName)
    setError('')
    setStatus('')
    try {
      saveAgentConsent(toolName, consent)
      setTools((current) => current.map((tool) =>
        tool.name === toolName ? { ...tool, consent } : tool,
      ))
    } catch (storageError) {
      setError(`Could not save this browser preference: ${messageOf(storageError)}`)
      setSavingTool('')
      return
    }
    if (!api.isConnected) {
      setStatus(`${toolName} saved on this browser. It will sync when a Core workspace connects.`)
      setSavingTool('')
      return
    }
    try {
      await api.setAgentToolConsent(toolName, consent)
      setStatus(`${toolName} permission saved and synced to Core.`)
    } catch (saveError) {
      setError(`${messageOf(saveError)} Your choice is saved on this browser and will sync when Core reconnects.`)
    } finally {
      setSavingTool('')
    }
  }

  const questionnaire = tools.find((tool) => tool.name === 'planning_questionnaire')

  return (
    <section className="max-w-3xl">
      <PanelHeader
        title={tx('Build and Agent Permissions')}
        description={tx('Choose which tools Seltra can use. Ask keeps each tool use under your control; Always allow applies only to the selected tool.')}
        onRefresh={() => void loadTools()}
        loading={loading}
      />
      {questionnaire && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#1f8f4a]/40 bg-[#14532d]/20 p-4">
          <div className="flex min-w-0 items-start gap-3">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#3ddc84]" />
            <div>
              <p className="text-[13px] font-medium text-white">{tx('Initial build questionnaire')}</p>
              <p className="mt-1 text-[12px] leading-relaxed text-white/50">
                {tx('The blueprint flow needs this tool. “Ask” enables it while still requiring approval each time.')}
              </p>
            </div>
          </div>
          {questionnaire.consent === 'never' ? (
            <button
              type="button"
              onClick={() => void updateConsent(questionnaire.name, 'ask')}
              disabled={Boolean(savingTool) || loading}
              className="h-8 shrink-0 rounded-lg bg-[#1f8f4a] px-3 text-[12px] font-medium text-white hover:bg-[#187a3e] disabled:opacity-50"
            >
              {savingTool === questionnaire.name ? tx('Saving…') : tx('Enable with Ask')}
            </button>
          ) : (
            <span className="shrink-0 rounded-full border border-[#1f8f4a]/50 px-2.5 py-1 text-[11px] text-[#86efac]">
              {questionnaire.consent === 'always' ? tx('Always allowed') : tx('Enabled · asks each time')}
            </span>
          )}
        </div>
      )}

      {error && (
        <div role="alert" className="mt-4 rounded-lg border border-red-400/25 bg-red-500/10 px-3 py-2 text-[12px] text-red-200">
          {error}
        </div>
      )}
      {!api.isConnected && (
        <p className="mt-4 rounded-lg border border-amber-300/20 bg-amber-400/[0.07] px-3 py-2 text-[12px] leading-relaxed text-amber-100/80">
          {tx('Core is not connected to a workspace right now. You can still change and save these preferences; they will sync when the next workspace connects.')}
        </p>
      )}
      {status && <p role="status" className="mt-3 text-[12px] text-[#86efac]">{status}</p>}

      {loading && tools.length === 0 ? (
        <div className="mt-5 flex items-center gap-2 text-[13px] text-white/50">
          <LoaderCircle className="h-4 w-4 animate-spin" />
          {tx('Loading Core permissions…')}
        </div>
      ) : tools.length > 0 ? (
        <div className="mt-5 divide-y divide-white/[0.08]">
          {tools.map((tool) => (
            <label key={tool.name} className="flex items-center justify-between gap-5 py-3.5">
              <span className="min-w-0">
                <span className="block font-mono text-[12px] text-white">{tool.name}</span>
                <span className="mt-1 block max-w-xl truncate text-[12px] leading-relaxed text-white/40" title={tool.description}>{oneLineToolDescription(tool.description)}</span>
                <span className="mt-1 block text-[10px] text-white/30">
                  {tool.isAllowedByDefault ? tx('Allowed by default') : tx('Requires permission')}
                </span>
              </span>
              <select
                aria-label={`${tool.name} permission`}
                value={tool.consent}
                disabled={Boolean(savingTool) || loading}
                onChange={(event) => void updateConsent(tool.name, event.target.value as AgentToolConsent)}
                className="h-8 w-[150px] shrink-0 rounded-lg border border-white/10 bg-[#1a1a1a] px-2 text-[12px] text-white outline-none focus:ring-1 focus:ring-[#1f8f4a] disabled:opacity-50"
              >
                <option value="ask">{tx('Ask')}</option>
                <option value="always">{tx('Always allow')}</option>
                <option value="never">{tx('Never allow')}</option>
              </select>
            </label>
          ))}
        </div>
      ) : !error ? (
        <p className="mt-5 text-[13px] text-white/45">{tx('Core did not return any available agent tools.')}</p>
      ) : null}
    </section>
  )
}

export function AdvancedBuildSettingsPanel({ api }: { api: CoreSettingsApi }) {
  const language = useDashboardLanguage()
  const tx = (text: string) => translateDashboardText(text, language)
  const [settings, setSettings] = useState<WebAdvancedSettings | null>(() =>
    typeof window === 'undefined' ? DEFAULT_ADVANCED_SETTINGS : currentAdvancedSettings(),
  )
  const [loading, setLoading] = useState(api.isConnected)
  const [savingSetting, setSavingSetting] = useState<keyof WebAdvancedSettings | ''>('')
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')

  const loadSettings = useCallback(async () => {
    if (!api.isConnected) {
      setSettings(currentAdvancedSettings())
      setLoading(false)
      setError('')
      setStatus('')
      return
    }
    setLoading(true)
    setError('')
    try {
      const remote = await api.getAdvancedSettings()
      const preferred = storedAdvancedSettings()
      const next = { ...remote, ...preferred }
      setSettings(next)
      if (preferred) {
        await api.updateAdvancedSettings(preferred)
      }
    } catch (loadError) {
      setError(messageOf(loadError))
      setSettings(currentAdvancedSettings())
    } finally {
      setLoading(false)
    }
  }, [api])

  useEffect(() => {
    void loadSettings()
  }, [loadSettings])

  const updateSetting = async (key: keyof WebAdvancedSettings) => {
    if (!settings) return
    const next = { ...settings, [key]: !settings[key] }
    try {
      window.localStorage.setItem(CORE_ADVANCED_SETTINGS_KEY, JSON.stringify(next))
      setSettings(next)
      setError('')
      setStatus('')
    } catch (storageError) {
      setError(`Could not save this browser preference: ${messageOf(storageError)}`)
      return
    }
    if (!api.isConnected) {
      setStatus('Preference saved on this browser. It will sync when a Core workspace connects.')
      return
    }
    setSavingSetting(key)
    try {
      const saved = await api.updateAdvancedSettings({ [key]: next[key] })
      setSettings({ ...next, ...saved })
      setStatus('Preference saved and synced to Core.')
    } catch (saveError) {
      setError(`${messageOf(saveError)} Your choice is saved on this browser and will sync when Core reconnects.`)
    } finally {
      setSavingSetting('')
    }
  }

  return (
    <section className="max-w-3xl">
      <PanelHeader
        title={tx('Advanced')}
        description={tx('These options change how Core runs build tools. Keep the defaults unless a workflow requires otherwise.')}
        onRefresh={() => void loadSettings()}
        loading={loading}
      />
      {error && (
        <div role="alert" className="mt-4 rounded-lg border border-red-400/25 bg-red-500/10 px-3 py-2 text-[12px] text-red-200">
          {error}
        </div>
      )}
      {!api.isConnected && (
        <p className="mt-4 rounded-lg border border-amber-300/20 bg-amber-400/[0.07] px-3 py-2 text-[12px] leading-relaxed text-amber-100/80">
          {tx('Core is not connected to a workspace right now. You can still change and save these preferences; they will sync when the next workspace connects.')}
        </p>
      )}
      {status && <p role="status" className="mt-3 text-[12px] text-[#86efac]">{status}</p>}
      {settings && (
        <div className="mt-4 divide-y divide-white/[0.08]">
          <div className="flex items-center justify-between gap-8 py-3.5">
            <div className="min-w-0">
              <p className="text-[13px] text-white">{tx('Enable sandbox script execution')}</p>
              <p className="mt-1 max-w-xl text-[12px] leading-relaxed text-white/40">
                {tx('Lets agent attachment scripts inspect files in the isolated workspace.')}
              </p>
            </div>
            <SettingsSwitch
              label={tx('Enable sandbox script execution')}
              checked={settings.enableSandboxScriptExecution}
              disabled={loading || savingSetting !== ''}
              onChange={() => void updateSetting('enableSandboxScriptExecution')}
            />
          </div>
          <div className="flex items-center justify-between gap-8 py-3.5">
            <div className="min-w-0">
              <p className="text-[13px] text-white">{tx('Block unsafe npm packages')}</p>
              <p className="mt-1 max-w-xl text-[12px] leading-relaxed text-white/40">
                {tx('Prevents Core from installing packages that match its unsafe-package rules.')}
              </p>
            </div>
            <SettingsSwitch
              label={tx('Block unsafe npm packages')}
              checked={settings.blockUnsafeNpmPackages}
              disabled={loading || savingSetting !== ''}
              onChange={() => void updateSetting('blockUnsafeNpmPackages')}
            />
          </div>
          <div className="flex items-center justify-between gap-8 py-3.5">
            <div className="min-w-0">
              <p className="text-[13px] text-white">{tx('Auto-approve safe SQL')}</p>
              <p className="mt-1 max-w-xl text-[12px] leading-relaxed text-white/40">
                {tx('Only non-schema, non-destructive SQL is auto-approved. Schema changes and data deletion still need approval.')}
              </p>
            </div>
            <SettingsSwitch
              label={tx('Auto-approve safe SQL')}
              checked={settings.autoApproveNonSchemaSql}
              disabled={loading || savingSetting !== ''}
              onChange={() => void updateSetting('autoApproveNonSchemaSql')}
            />
          </div>
        </div>
      )}
      {loading && !settings && (
        <div className="mt-5 flex items-center gap-2 text-[13px] text-white/50">
          <LoaderCircle className="h-4 w-4 animate-spin" />
          {tx('Loading Core advanced settings…')}
        </div>
      )}
    </section>
  )
}
