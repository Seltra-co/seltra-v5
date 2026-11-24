import { Injectable } from '@nestjs/common'

export type LegacyStoreState = 'LIVE' | 'NOT_LIVE' | 'UNKNOWN'

@Injectable()
export class LegacyStoreGuard {
  /**
   * There are no live V4 storefronts, so no tenant has one to replace and publishing never needs the
   * replace-confirmation. If V4 stores ever exist again, put the real check here (return 'LIVE' for a
   * tenant whose V4 store is live, or 'UNKNOWN' to make team-mode publishing fail closed).
   */
  isLive(_tenant: Record<string, unknown>): LegacyStoreState {
    return 'NOT_LIVE'
  }
}
