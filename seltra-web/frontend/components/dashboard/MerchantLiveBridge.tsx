'use client'

import { useEffect } from 'react'
import { toast } from 'sonner'
import { onMerchantActivity, startMerchantLive } from '@/lib/merchant-live'

/** Keeps the dashboard's live connection open and announces paid orders as they happen. */
export function MerchantLiveBridge() {
  useEffect(() => startMerchantLive(), [])

  useEffect(() => onMerchantActivity((activity) => {
    if (activity.type !== 'payment_received') return
    const amount = activity.meta?.amount != null ? `${activity.meta.currency || 'GHS'} ${Number(activity.meta.amount).toFixed(2)}` : ''
    const who = activity.meta?.customerName || 'A customer'
    toast.success(`New paid order${amount ? `: ${amount}` : ''}`, { description: `${who} just paid. It is in Orders now.`, duration: 8000 })
  }), [])

  return null
}
