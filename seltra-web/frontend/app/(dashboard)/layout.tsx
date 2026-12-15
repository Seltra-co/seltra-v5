//seltra-web/frontend/app/(dashboard)/layout.tsx
import type { Metadata } from 'next'
import { preload } from 'react-dom'
import { noIndex } from '@/lib/seo'
import { FirstRunTour } from '@/components/dashboard/FirstRunTour'
import { UpdateNoticeBanner } from '@/components/dashboard/UpdateNoticeBanner'
import { MerchantLiveBridge } from '@/components/dashboard/MerchantLiveBridge'

export const metadata: Metadata = {
  ...noIndex,
  title: 'Dashboard',
}

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  // The Agent home paints this behind everything. Without the hint it is only requested after the page's JavaScript
  // has rendered, which on a slow phone connection makes it the last thing to arrive (and the largest paint).
  preload('/seltra/hero/hero-background.png', { as: 'image', fetchPriority: 'high' })
  return <>{children}<UpdateNoticeBanner /><MerchantLiveBridge /><FirstRunTour /></>
}
