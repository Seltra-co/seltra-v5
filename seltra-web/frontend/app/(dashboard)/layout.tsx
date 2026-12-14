//seltra-web/frontend/app/(dashboard)/layout.tsx
import type { Metadata } from 'next'
import { noIndex } from '@/lib/seo'
import { FirstRunTour } from '@/components/dashboard/FirstRunTour'
import { UpdateNoticeBanner } from '@/components/dashboard/UpdateNoticeBanner'
import { MerchantLiveBridge } from '@/components/dashboard/MerchantLiveBridge'

export const metadata: Metadata = {
  ...noIndex,
  title: 'Dashboard',
}

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return <>{children}<UpdateNoticeBanner /><MerchantLiveBridge /><FirstRunTour /></>
}
