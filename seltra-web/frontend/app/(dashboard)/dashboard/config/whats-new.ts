import { FIGMA_IMPORT_ENABLED } from '@/lib/builder/figma-connect'

export const WHATS_NEW: Record<string, { title: string; body: string }> = {
  '5.0': {
    title: "What's new in Seltra 5.0",
    body: `Build a full-stack app for your business by describing what you need. ${FIGMA_IMPORT_ENABLED ? 'Import designs from Figma, attach' : 'Attach'} images, or use your voice to bring your idea to life.`,
  },
}

export const CURRENT_ANNOUNCEMENT_VERSION = '5.0'
