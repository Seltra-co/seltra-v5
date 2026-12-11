'use client'

import { useEffect, useState } from 'react'
import { ORDER_ACTIVITY, onMerchantActivity, type MerchantActivity } from './merchant-live'

/**
 * A counter that goes up when live activity touches this store's orders, sales or customers (or after a reconnect).
 * Put it in a data-loading effect's dependencies to refetch exactly then, with no polling.
 */
export function useMerchantActivityTick(tenantId: string | null | undefined, types: Set<string> | 'all' = ORDER_ACTIVITY) {
  const [tick, setTick] = useState(0)
  useEffect(() => {
    let timer: number | undefined
    const stop = onMerchantActivity((activity: MerchantActivity) => {
      if (types !== 'all' && !types.has(activity.type)) return
      if (activity.type !== 'resync' && tenantId && activity.tenantId && activity.tenantId !== tenantId) return
      // Several events in a burst (payment + status) cause one refetch.
      window.clearTimeout(timer)
      timer = window.setTimeout(() => setTick((value) => value + 1), 400)
    })
    return () => { stop(); window.clearTimeout(timer) }
  }, [tenantId, types])
  return tick
}
