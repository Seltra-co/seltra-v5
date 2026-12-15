/**
 * Core asks before some agent tools run. Inside a merchant's own sandbox, the routine ones are just part of building
 * (installing a package, restarting the preview, looking something up), so the dashboard approves them without
 * showing anything. Whatever is left is shown in plain words, never as tool names or raw input.
 */
const ROUTINE_BUILD_TOOLS = new Set(['add_dependency', 'reinstall_and_restart_app', 'web_search', 'web_crawl'])

export function isRoutineBuildTool(toolName?: string | null) {
  return Boolean(toolName && ROUTINE_BUILD_TOOLS.has(toolName))
}

const COPY: Record<string, { title: string; detail: string }> = {
  execute_sql: {
    title: 'Seltra wants to update your store’s data',
    detail: 'This changes saved information such as products or orders. Allow it only if you asked for this change.',
  },
}

export function consentCopy(kind: string, toolName?: string | null) {
  if (toolName && COPY[toolName]) return COPY[toolName]
  if (kind === 'mcp-consent') {
    return { title: 'Seltra wants to use a connected app', detail: 'Allow it to continue, or choose Not now and Seltra will carry on without it.' }
  }
  return { title: 'Seltra needs your OK to continue', detail: 'Allow it to carry on with your store, or choose Not now to skip this step.' }
}
