//backend/src/credits/credits.service.ts
import { HttpException, Injectable } from '@nestjs/common'
import { Cron } from '@nestjs/schedule'
import { randomUUID } from 'node:crypto'
import { prisma } from '../db'
import { type CreditPeriod, creditPolicyForPlan, currentUtcCreditPeriodStart, isCreditWindowExpired, runStartMinimumUnits, toUserCredits, utcMonthStart } from '../common/credit-plan'
import { billableInputTokens, cachedInputCreditRate, creditCost, roleTokenWeight, type ModelRole } from '../ai/model-router'
import { mirrorWorkspaceCredit } from './workspace_credit_mirror'

function canonicalPlan(plan?: string | null) {
  return plan === 'premium' || plan === 'pro' ? 'premium' : 'free'
}

const CREDIT_TRANSACTION_OPTIONS = { maxWait: 10_000, timeout: 20_000 }

/** Units a run budget must still be able to hold to continue a run that already started. */
const MIN_RUN_HOLD = 20
/**
 * A run budget still held after this long belongs to a gateway that died mid-run; it is released. A live run settles
 * its hold within minutes of going quiet, so waiting longer only keeps a merchant from building.
 */
const STALE_RUN_BUDGET_MS = positiveIntegerEnv('CREDIT_HOLD_STALE_MINUTES', 20) * 60_000
/** A hold whose project was deleted cannot be matched to a live build any more; Core settles it at once, so only a short grace period applies. */
const ORPHAN_RUN_BUDGET_MS = 3 * 60_000
const HOLD_KINDS = ['core_run_budget', 'core_usage_reservation']
/** Holds that no longer belong to running work: too old, or left behind by a project that was deleted. */
function staleHoldFilter(now = Date.now()) {
  return [
    { createdAt: { lt: new Date(now - STALE_RUN_BUDGET_MS) } },
    { projectId: null, createdAt: { lt: new Date(now - ORPHAN_RUN_BUDGET_MS) } },
  ]
}
const MODEL_ROLES: ModelRole[] = ['reasoning', 'default', 'fast', 'vision', 'image']

function positiveIntegerEnv(name: string, fallback: number) {
  const value = Number(process.env[name])
  return Number.isSafeInteger(value) && value > 0 ? value : fallback
}

/**
 * Units a run's hold leaves free in the balance. A build's images are not paid from the run's hold:
 * each one is reserved separately (ENGINE_IMAGE_CREDIT_COST units), and so is a second run started
 * meanwhile. A hold of the whole balance (a free account's whole day) refused all of them.
 * Room for RUN_HOLD_IMAGE_ROOM images plus one small edit.
 */
function runHoldRoomUnits() {
  const images = positiveIntegerEnv('RUN_HOLD_IMAGE_ROOM', 16) * positiveIntegerEnv('ENGINE_IMAGE_CREDIT_COST', 3)
  return images + runStartMinimumUnits('edit')
}

/**
 * The gateway checks each model call against the hold with its largest possible cost, so the room is
 * never taken from a hold smaller than this: below it the run's own calls would be refused instead.
 */
function runHoldCallFloorUnits() {
  return positiveIntegerEnv('RUN_HOLD_CALL_FLOOR_UNITS', 300)
}

export type RunUsageItem = { role: ModelRole; calls: number; tokensIn: number; tokensOut: number; cachedTokensIn?: number }

/** The metering rules the gateway needs to count a run locally with exactly the Backend's formulas. */
export function runMeteringRates() {
  return {
    minCharge: Math.max(1, Number(process.env.CREDITS_MIN_CHARGE_PER_CALL ?? 1) || 1),
    cachedRate: cachedInputCreditRate(),
    weights: Object.fromEntries(MODEL_ROLES.map((role) => [role, roleTokenWeight(role)])) as Record<ModelRole, number>,
  }
}

/** Credits for one aggregated role bucket: the same rule as creditCost, with the per-call minimum. */
export function runItemCost(item: RunUsageItem): number {
  const minimum = Math.max(1, Number(process.env.CREDITS_MIN_CHARGE_PER_CALL ?? 1) || 1)
  const billable = billableInputTokens(item.tokensIn, item.cachedTokensIn ?? 0)
  const metered = Math.ceil(((billable + Math.max(0, item.tokensOut)) / 1000) * roleTokenWeight(item.role))
  return Math.max(item.calls * minimum, metered)
}

@Injectable()
export class CreditsService {
  async ensureWorkspaceMirror(userId: string) {
    let account = await prisma.userCredit.findUnique({ where: { userId } })
    if (!account) {
      const user = await prisma.user.findUnique({ where: { id: userId }, select: { plan: true } })
      if (!user) throw new Error('Cannot mirror credits for an unknown user.')
      return this.ensureAccount(userId, user.plan)
    }
    await prisma.$transaction((tx) => mirrorWorkspaceCredit(tx, account!))
    return account
  }

  async ensureAccount(userId: string, plan?: string | null) {
    const normalizedPlan = canonicalPlan(plan)
    const policy = creditPolicyForPlan(normalizedPlan)
    let account = await prisma.userCredit.findUnique({ where: { userId } })
    if (!account) {
      const allowance = policy.allowance
      try {
        account = await prisma.$transaction(async (tx) => {
          const created = await tx.userCredit.create({ data: { userId, balance: allowance, lifetimeGranted: allowance, windowAllowance: allowance, plan: normalizedPlan } })
          await tx.userCreditLedger.create({ data: { id: randomUUID(), userId, kind: 'grant', delta: allowance, balanceAfter: allowance, meta: { reason: 'initial_user_plan_allowance', granted: allowance, plan: normalizedPlan, period: policy.period } } })
          await mirrorWorkspaceCredit(tx, created)
          return created
        })
      } catch (error) {
        if (!(typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002')) throw error
        account = await prisma.userCredit.findUnique({ where: { userId } })
      }
    }
    if (!account) throw new Error('Could not initialize the user credit account.')

    const reset = this.resetReason(account, normalizedPlan)
    if (reset) {
      account = await this.grant(userId, await this.periodGrant(userId, normalizedPlan), reset, 'reset', normalizedPlan)
    } else {
      await prisma.$transaction((tx) => mirrorWorkspaceCredit(tx, account!))
    }
    return account
  }

  async getAccountSnapshot(userId: string, plan?: string | null) {
    const normalizedPlan = canonicalPlan(plan)
    const account = await prisma.userCredit.findUnique({ where: { userId } })
    if (!account) return this.ensureAccount(userId, normalizedPlan)
    const reset = this.resetReason(account, normalizedPlan)
    if (reset) return this.grant(userId, await this.periodGrant(userId, normalizedPlan), reset, 'reset', normalizedPlan)
    // Reads for the session/credits UI do not need to rewrite the legacy
    // workspace mirror. Usage commits and plan grants keep that mirror fresh.
    return account
  }

  /**
   * Why the account needs a fresh grant now, or null. A lowered allowance applies at once (this is how
   * accounts created under the old token allowance move to the merchant-credit scale); a raised one
   * applies at the next period.
   */
  private resetReason(account: { windowStartedAt: Date; plan: string; windowAllowance: number }, plan: 'free' | 'premium') {
    const policy = creditPolicyForPlan(plan)
    if (account.plan !== plan) return 'plan_allowance_changed'
    if (isCreditWindowExpired(account.windowStartedAt, new Date(), policy.period)) return policy.period === 'month' ? 'monthly_utc_reset' : 'daily_utc_reset'
    if (account.windowAllowance > policy.allowance) return 'plan_allowance_changed'
    return null
  }

  /** Units the next period grants: the nominal allowance, limited by the Free monthly cap. */
  private async periodGrant(userId: string, plan: 'free' | 'premium') {
    const policy = creditPolicyForPlan(plan)
    if (policy.monthlyCapUnits === undefined) return policy.allowance
    const granted = await this.monthGrantedUnits(userId)
    return Math.max(0, Math.min(policy.allowance, policy.monthlyCapUnits - granted))
  }

  /** Free-plan units granted so far this UTC calendar month (daily resets and the sign-up grant). */
  async monthGrantedUnits(userId: string, now = new Date()) {
    const rows = await prisma.userCreditLedger.findMany({
      where: { userId, kind: { in: ['grant', 'reset'] }, createdAt: { gte: utcMonthStart(now) } },
      select: { meta: true },
    })
    let total = 0
    for (const row of rows) {
      const meta = row.meta as { granted?: unknown; plan?: unknown } | null
      if (meta?.plan === 'free' && typeof meta.granted === 'number' && meta.granted > 0) total += meta.granted
    }
    return total
  }

  /** The merchant-facing credit view, including the Free monthly allowance still to come. */
  async userFacingSummary(userId: string, plan?: string | null) {
    // Credits left behind by a build that never finished come back as soon as anyone looks, so what is shown adds up.
    await this.releaseStaleHolds(userId).catch(() => undefined)
    const account = await this.getAccountSnapshot(userId, plan)
    const policy = creditPolicyForPlan(account.plan)
    // Independent reads: one database round trip instead of two.
    const [monthGranted, periodUsed, held] = await Promise.all([
      policy.monthlyCapUnits !== undefined ? this.monthGrantedUnits(userId) : Promise.resolve(undefined),
      this.periodUsedUnits(userId, policy.period, new Date(), account.windowStartedAt),
      this.heldUnits(userId),
    ])
    return { account, monthGranted, periodUsed, heldUnits: held }
  }

  /**
   * Units set aside by runs and images still in progress. A hold older than a run can last was left behind by
   * something that never settled it, so it is not reported as work in progress.
   */
  async heldUnits(userId: string) {
    const holds = await prisma.userCreditLedger.aggregate({
      where: {
        userId,
        kind: { in: HOLD_KINDS },
        createdAt: { gte: new Date(Date.now() - STALE_RUN_BUDGET_MS) },
        NOT: { projectId: null, createdAt: { lt: new Date(Date.now() - ORPHAN_RUN_BUDGET_MS) } },
      },
      _sum: { delta: true },
    })
    return Math.max(0, -(holds._sum.delta ?? 0))
  }

  /**
   * Units actually spent since the current period began (settled usage only; holds in flight are not counted).
   * When the account's window restarted later than that (a plan change or a support reset mid-period), only usage
   * since the restart counts, so the merchant sees the fresh allowance as unused.
   */
  async periodUsedUnits(userId: string, period: CreditPeriod, now = new Date(), windowStartedAt?: Date) {
    const periodStart = currentUtcCreditPeriodStart(now, period)
    const since = windowStartedAt && windowStartedAt > periodStart && windowStartedAt <= now ? windowStartedAt : periodStart
    const spent = await prisma.userCreditLedger.aggregate({
      // Images are charged under the engine's own kinds: a reservation, less anything released or adjusted.
      where: { userId, kind: { in: ['usage', 'seltra_engine_reserve', 'seltra_engine_release', 'seltra_engine_usage'] }, createdAt: { gte: since } },
      _sum: { delta: true },
    })
    return Math.max(0, -(spent._sum.delta ?? 0))
  }

  async commitUsage(input: { userId: string; runId?: string; projectId?: string; role: ModelRole; tokensIn: number; tokensOut: number; reason?: string }) {
    const charge = creditCost(input.tokensIn, input.tokensOut, input.role)
    return prisma.$transaction(async (tx) => {
      const changed = await tx.userCredit.updateMany({
        where: { userId: input.userId, balance: { gte: charge } },
        data: { balance: { decrement: charge }, lifetimeUsed: { increment: charge } },
      })
      if (changed.count !== 1) {
        const current = await tx.userCredit.findUnique({ where: { userId: input.userId }, select: { balance: true } })
        throw new Error(`INSUFFICIENT_CREDITS:${current?.balance ?? 0}`)
      }
      const updated = await tx.userCredit.findUniqueOrThrow({ where: { userId: input.userId } })
      await tx.userCreditLedger.create({
        data: {
          id: randomUUID(), userId: input.userId, runId: input.runId, projectId: input.projectId,
          kind: 'usage', delta: -charge, balanceAfter: updated.balance, modelRole: input.role,
          tokensIn: input.tokensIn, tokensOut: input.tokensOut,
          meta: input.reason ? { reason: input.reason } : undefined,
        },
      })
      await mirrorWorkspaceCredit(tx, updated)
      return updated
    }, CREDIT_TRANSACTION_OPTIONS)
  }

  async reserveCoreUsage(input: {
    reservationId: string
    userId: string
    projectId: string
    runId: string
    role: ModelRole
    maxTokensIn: number
    maxTokensOut: number
  }) {
    if (![input.maxTokensIn, input.maxTokensOut].every((value) => Number.isSafeInteger(value) && value >= 0)) {
      throw new HttpException('Invalid token reservation.', 400)
    }
    const reservedCredits = creditCost(input.maxTokensIn, input.maxTokensOut, input.role)
    const reservationMeta = {
      reservationId: input.reservationId,
      role: input.role,
      maxTokensIn: input.maxTokensIn,
      maxTokensOut: input.maxTokensOut,
      reservedCredits,
      state: 'reserved',
    }
    const existing = await prisma.userCreditLedger.findUnique({ where: { id: input.reservationId } })
    if (existing) {
      const meta = existing.meta as Record<string, unknown> | null
      if (
        existing.userId !== input.userId ||
        existing.projectId !== input.projectId ||
        meta?.reservationId !== input.reservationId ||
        meta.maxTokensIn !== input.maxTokensIn ||
        meta.maxTokensOut !== input.maxTokensOut ||
        meta.role !== input.role
      ) {
        throw new HttpException('Usage reservation ID conflicts with an existing ledger entry.', 409)
      }
      if (existing.kind !== 'core_usage_reservation') {
        throw new HttpException('Usage reservation has already been settled.', 409)
      }
      const current = await prisma.userCredit.findUniqueOrThrow({ where: { userId: input.userId }, select: { balance: true } })
      return { reservationId: input.reservationId, reservedCredits, balance: current.balance }
    }

    let balance: number
    try {
      balance = await prisma.$transaction(async (tx) => {
        const changed = await tx.userCredit.updateMany({
          where: { userId: input.userId, balance: { gte: reservedCredits } },
          data: { balance: { decrement: reservedCredits } },
        })
        if (changed.count !== 1) {
          throw new HttpException('Your Seltra account has insufficient credits for this request.', 402)
        }
        const updated = await tx.userCredit.findUniqueOrThrow({ where: { userId: input.userId } })
        await tx.userCreditLedger.create({
          data: {
            id: input.reservationId,
            userId: input.userId,
            projectId: input.projectId,
            runId: input.runId,
            kind: 'core_usage_reservation',
            delta: -reservedCredits,
            balanceAfter: updated.balance,
            modelRole: input.role,
            meta: reservationMeta,
          },
        })
        await mirrorWorkspaceCredit(tx, updated)
        return updated.balance
      }, CREDIT_TRANSACTION_OPTIONS)
    } catch (error) {
      if (!(typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002')) throw error
      const concurrent = await prisma.userCreditLedger.findUnique({ where: { id: input.reservationId } })
      const meta = concurrent?.meta as Record<string, unknown> | null
      if (
        concurrent?.kind === 'core_usage_reservation' &&
        concurrent.userId === input.userId &&
        concurrent.projectId === input.projectId &&
        meta?.maxTokensIn === input.maxTokensIn &&
        meta.maxTokensOut === input.maxTokensOut &&
        meta.role === input.role
      ) {
        const current = await prisma.userCredit.findUniqueOrThrow({ where: { userId: input.userId }, select: { balance: true } })
        return { reservationId: input.reservationId, reservedCredits, balance: current.balance }
      }
      throw error
    }
    return { reservationId: input.reservationId, reservedCredits, balance }
  }

  async settleCoreUsage(input: {
    reservationId: string
    userId: string
    projectId: string
    role: ModelRole
    tokensIn: number
    tokensOut: number
    /** Part of tokensIn the model served from its prompt cache; billed at the cached rate. */
    cachedTokensIn?: number
    ok: boolean
  }) {
    if (![input.tokensIn, input.tokensOut].every((value) => Number.isSafeInteger(value) && value >= 0)) {
      throw new HttpException('Invalid usage settlement.', 400)
    }
    const cachedTokensIn = input.cachedTokensIn ?? 0
    if (!Number.isSafeInteger(cachedTokensIn) || cachedTokensIn < 0 || cachedTokensIn > input.tokensIn) {
      throw new HttpException('Invalid cached token count.', 400)
    }
    return prisma.$transaction(async (tx) => {
      const reservation = await tx.userCreditLedger.findUnique({ where: { id: input.reservationId } })
      if (!reservation || reservation.userId !== input.userId || reservation.projectId !== input.projectId) {
        throw new HttpException('Usage reservation was not found for this workspace.', 404)
      }
      const reservationMeta = reservation.meta as Record<string, unknown> | null
      if (reservationMeta?.reservationId !== input.reservationId || reservation.modelRole !== input.role) {
        throw new HttpException('Usage reservation does not match this request.', 409)
      }
      const actualCredits = input.ok ? creditCost(billableInputTokens(input.tokensIn, cachedTokensIn), input.tokensOut, input.role) : 0
      if (reservation.kind !== 'core_usage_reservation') {
        const alreadySettled =
          (reservation.kind === 'usage' && input.ok && reservation.tokensIn === input.tokensIn && reservation.tokensOut === input.tokensOut) ||
          (reservation.kind === 'usage_reservation_released' && !input.ok)
        if (alreadySettled) {
          const current = await tx.userCredit.findUniqueOrThrow({ where: { userId: input.userId }, select: { balance: true } })
          return { recorded: true, balance: current.balance }
        }
        throw new HttpException('Usage reservation has already been settled differently.', 409)
      }
      const reservedCredits = -reservation.delta
      if (!Number.isSafeInteger(reservedCredits) || reservedCredits < 1) {
        throw new HttpException('Usage reservation is invalid.', 409)
      }

      if (actualCredits > reservedCredits) {
        const changed = await tx.userCredit.updateMany({
          where: { userId: input.userId, balance: { gte: actualCredits - reservedCredits } },
          data: {
            balance: { decrement: actualCredits - reservedCredits },
            lifetimeUsed: { increment: actualCredits },
          },
        })
        if (changed.count !== 1) {
          throw new HttpException('Completed usage exceeded its reserved credit balance.', 402)
        }
      } else {
        await tx.userCredit.update({
          where: { userId: input.userId },
          data: {
            balance: { increment: reservedCredits - actualCredits },
            lifetimeUsed: { increment: actualCredits },
          },
        })
      }
      const updated = await tx.userCredit.findUniqueOrThrow({ where: { userId: input.userId } })
      const changedReservation = await tx.userCreditLedger.updateMany({
        where: { id: input.reservationId, kind: 'core_usage_reservation' },
        data: {
          kind: actualCredits ? 'usage' : 'usage_reservation_released',
          delta: actualCredits ? -actualCredits : 0,
          balanceAfter: updated.balance,
          tokensIn: input.ok ? input.tokensIn : 0,
          tokensOut: input.ok ? input.tokensOut : 0,
          meta: {
            ...reservationMeta,
            state: input.ok ? 'settled' : 'released',
            settledCredits: actualCredits,
            cachedTokensIn: input.ok ? cachedTokensIn : 0,
            cachedInputCreditRate: cachedInputCreditRate(),
          },
        },
      })
      if (changedReservation.count !== 1) {
        throw new HttpException('Usage reservation was settled concurrently.', 409)
      }
      await mirrorWorkspaceCredit(tx, updated)
      return { recorded: true, balance: updated.balance }
    }, CREDIT_TRANSACTION_OPTIONS)
  }

  /**
   * One credit hold for a whole build run instead of one reservation per model call. The gateway meters
   * the run locally against this hold and settles once at the end, so the build is not slowed by a
   * database round trip on every step. The hold is never more than the balance, so a run can never
   * spend credits the account does not have.
   */
  async reserveRunBudget(input: { reservationId: string; userId: string; projectId: string; runId: string; requestedCredits: number }) {
    if (!Number.isSafeInteger(input.requestedCredits) || input.requestedCredits < 1 || input.requestedCredits > 200_000) {
      throw new HttpException('Invalid run budget.', 400)
    }
    const rates = runMeteringRates()
    const existing = await prisma.userCreditLedger.findUnique({ where: { id: input.reservationId } })
    if (existing) {
      if (existing.userId !== input.userId || existing.projectId !== input.projectId) throw new HttpException('Run budget ID conflicts with an existing ledger entry.', 409)
      if (existing.kind !== 'core_run_budget') throw new HttpException('Run budget has already been settled.', 409)
      const current = await prisma.userCredit.findUniqueOrThrow({ where: { userId: input.userId }, select: { balance: true } })
      return { reservationId: input.reservationId, held: -existing.delta, balance: current.balance, rates }
    }
    const result = await prisma.$transaction(async (tx) => {
      await this.releaseStaleRunBudgets(tx, input.userId)
      const account = await tx.userCredit.findUniqueOrThrow({ where: { userId: input.userId } })
      // Never knowingly start a build that cannot finish: a run's first hold needs the measured cost of a
      // complete first build (or of an edit, once the project has been built). Later holds of a run
      // that already started only need the per-call minimum.
      const runStarted = await tx.userCreditLedger.findFirst({ where: { userId: input.userId, runId: input.runId }, select: { id: true } })
      let required = MIN_RUN_HOLD
      if (!runStarted) {
        const built = await tx.userCreditLedger.findFirst({ where: { userId: input.userId, projectId: input.projectId, kind: 'usage' }, select: { id: true } })
        required = Math.max(MIN_RUN_HOLD, runStartMinimumUnits(built ? 'edit' : 'first_build'))
        if (account.balance < required) {
          // Credits held by a build that is still finishing come back when it settles: say so instead of "you have 0".
          const holds = await tx.userCreditLedger.aggregate({ where: { userId: input.userId, kind: 'core_run_budget' }, _sum: { delta: true } })
          const heldElsewhere = -(holds._sum.delta ?? 0)
          if (heldElsewhere > 0 && account.balance + heldElsewhere >= required) {
            throw new HttpException('Your last change is still finishing. Send this again in a moment, once it is done.', 409)
          }
          throw new HttpException(
            built
              ? `This change needs at least ${toUserCredits(required)} credits and you have ${toUserCredits(account.balance)}. Your credits reset soon, or upgrade to Pro for a larger shared allowance.`
              : `A complete first build needs about ${toUserCredits(required)} credits and you have ${toUserCredits(account.balance)}, so it was not started (it would stop halfway). Try again after your credits reset, describe a smaller first version, or upgrade to Pro.`,
            402,
          )
        }
      }
      // Hold what the run may use, but leave room for its images and another run when the balance is
      // small, never shrinking the hold below one call's worth (or below what the run needs to start).
      const floor = Math.max(required, Math.min(account.balance, runHoldCallFloorUnits()))
      const held = Math.min(input.requestedCredits, account.balance, Math.max(floor, account.balance - runHoldRoomUnits()))
      if (held < required) {
        const holds = await tx.userCreditLedger.aggregate({ where: { userId: input.userId, kind: 'core_run_budget' }, _sum: { delta: true } })
        if (-(holds._sum.delta ?? 0) > 0) {
          throw new HttpException('Your last change is still finishing. Send this again in a moment, once it is done.', 409)
        }
        throw new HttpException('Your Seltra account has insufficient credits for this request.', 402)
      }
      const changed = await tx.userCredit.updateMany({ where: { userId: input.userId, balance: { gte: held } }, data: { balance: { decrement: held } } })
      if (changed.count !== 1) throw new HttpException('Your Seltra account has insufficient credits for this request.', 402)
      const updated = await tx.userCredit.findUniqueOrThrow({ where: { userId: input.userId } })
      await tx.userCreditLedger.create({
        data: {
          id: input.reservationId, userId: input.userId, projectId: input.projectId, runId: input.runId,
          kind: 'core_run_budget', delta: -held, balanceAfter: updated.balance,
          meta: { state: 'held', heldCredits: held, runId: input.runId },
        },
      })
      await mirrorWorkspaceCredit(tx, updated)
      return { held, balance: updated.balance }
    }, CREDIT_TRANSACTION_OPTIONS)
    return { reservationId: input.reservationId, ...result, rates }
  }

  /** Gives back every hold of this user that outlived its run. Safe to call at any time and from many places at once. */
  async releaseStaleHolds(userId: string) {
    await prisma.$transaction((tx) => this.releaseStaleRunBudgets(tx, userId), CREDIT_TRANSACTION_OPTIONS)
  }

  /** Every few minutes, so credits held by a run that died come back without waiting for the merchant to open the page. */
  @Cron('*/5 * * * *')
  async releaseAllStaleHolds() {
    const owners = await prisma.userCreditLedger.findMany({
      where: { kind: { in: HOLD_KINDS }, OR: staleHoldFilter() },
      distinct: ['userId'],
      select: { userId: true },
      take: 200,
    })
    for (const { userId } of owners) await this.releaseStaleHolds(userId).catch((error) => console.error('[credits] stale hold release failed', error instanceof Error ? error.name : 'unknown'))
  }

  /** Releases holds left behind by a gateway that stopped before it could settle. */
  private async releaseStaleRunBudgets(tx: any, userId: string) {
    const stale = await tx.userCreditLedger.findMany({
      where: { userId, kind: { in: HOLD_KINDS }, OR: staleHoldFilter() },
    })
    for (const row of stale as Array<{ id: string; delta: number; meta: Record<string, unknown> | null }>) {
      const held = -row.delta
      const flipped = await tx.userCreditLedger.updateMany({
        where: { id: row.id, kind: { in: ['core_run_budget', 'core_usage_reservation'] } },
        data: { kind: 'usage_reservation_released', delta: 0, meta: { ...(row.meta ?? {}), state: 'released_stale' } },
      })
      if (flipped.count === 1 && held > 0) await tx.userCredit.update({ where: { userId }, data: { balance: { increment: held } } })
    }
  }

  /**
   * Settles a run budget once, from the usage the gateway counted: refunds what was not used, or charges
   * the overrun up to what the account can still pay (the remainder is recorded as a shortfall, never
   * a negative balance). Repeating the same settlement changes nothing.
   */
  async settleRunBudget(input: { reservationId: string; userId: string; projectId: string; items: RunUsageItem[]; projectDeleted?: boolean }) {
    if (!Array.isArray(input.items) || input.items.length > MODEL_ROLES.length) throw new HttpException('Invalid run usage.', 400)
    for (const item of input.items) {
      const numbers = [item.calls, item.tokensIn, item.tokensOut, item.cachedTokensIn ?? 0]
      if (!MODEL_ROLES.includes(item.role) || !numbers.every((value) => Number.isSafeInteger(value) && value >= 0) || (item.cachedTokensIn ?? 0) > item.tokensIn) {
        throw new HttpException('Invalid run usage.', 400)
      }
    }
    const actual = input.items.reduce((sum, item) => sum + runItemCost(item), 0)
    const tokensIn = input.items.reduce((sum, item) => sum + item.tokensIn, 0)
    const tokensOut = input.items.reduce((sum, item) => sum + item.tokensOut, 0)
    return prisma.$transaction(async (tx) => {
      const row = await tx.userCreditLedger.findUnique({ where: { id: input.reservationId } })
      // When the project was deleted mid-run the ledger row lost its project link; the user must still match.
      const sameProject = row ? (input.projectDeleted ? row.projectId === null : row.projectId === input.projectId) : false
      if (!row || row.userId !== input.userId || !sameProject) throw new HttpException('Run budget was not found for this workspace.', 404)
      if (row.kind !== 'core_run_budget') {
        if (row.kind === 'usage' || row.kind === 'usage_reservation_released') {
          const current = await tx.userCredit.findUniqueOrThrow({ where: { userId: input.userId }, select: { balance: true } })
          return { recorded: true, balance: current.balance, charged: -row.delta, idempotent: true }
        }
        throw new HttpException('Run budget cannot be settled.', 409)
      }
      const held = -row.delta
      let charged = Math.min(actual, held)
      let shortfall = 0
      if (actual > held) {
        const account = await tx.userCredit.findUniqueOrThrow({ where: { userId: input.userId } })
        const take = Math.min(actual - held, account.balance)
        if (take > 0) {
          const changed = await tx.userCredit.updateMany({ where: { userId: input.userId, balance: { gte: take } }, data: { balance: { decrement: take } } })
          if (changed.count === 1) charged += take
        }
        shortfall = actual - charged
      } else if (held > actual) {
        await tx.userCredit.update({ where: { userId: input.userId }, data: { balance: { increment: held - actual } } })
      }
      await tx.userCredit.update({ where: { userId: input.userId }, data: { lifetimeUsed: { increment: charged } } })
      const updated = await tx.userCredit.findUniqueOrThrow({ where: { userId: input.userId } })
      const flipped = await tx.userCreditLedger.updateMany({
        where: { id: input.reservationId, kind: 'core_run_budget' },
        data: {
          kind: charged ? 'usage' : 'usage_reservation_released',
          delta: charged ? -charged : 0,
          balanceAfter: updated.balance,
          tokensIn, tokensOut,
          meta: { ...((row.meta as Record<string, unknown> | null) ?? {}), state: 'settled', heldCredits: held, settledCredits: charged, shortfall, items: input.items, cachedInputCreditRate: cachedInputCreditRate() },
        },
      })
      if (flipped.count !== 1) throw new HttpException('Run budget was settled concurrently.', 409)
      await mirrorWorkspaceCredit(tx, updated)
      return { recorded: true, balance: updated.balance, charged, shortfall }
    }, CREDIT_TRANSACTION_OPTIONS)
  }

  async grant(userId: string, amount: number, reason: string, kind: 'grant' | 'reset' = 'grant', plan?: string | null) {
    if (!Number.isInteger(amount) || amount < 0) throw new Error('Credit amount must be a non-negative integer.')
    const normalizedPlan = canonicalPlan(plan)
    return prisma.$transaction(async (tx) => {
      const previous = kind === 'reset' ? await tx.userCredit.findUnique({ where: { userId } }) : null
      const current = await tx.userCredit.upsert({
        where: { userId },
        create: { userId, balance: amount, lifetimeGranted: amount, windowAllowance: amount, plan: normalizedPlan },
        update: kind === 'reset'
          ? { balance: amount, lifetimeGranted: { increment: amount }, windowStartedAt: new Date(), windowAllowance: amount, plan: normalizedPlan }
          : { balance: { increment: amount }, lifetimeGranted: { increment: amount } },
      })
      await tx.userCreditLedger.create({
        data: {
          id: randomUUID(), userId, kind,
          delta: kind === 'reset' ? amount - (previous?.balance ?? 0) : amount,
          balanceAfter: current.balance,
          meta: kind === 'reset' ? { reason, granted: amount, plan: normalizedPlan, period: creditPolicyForPlan(normalizedPlan).period } : { reason },
        },
      })
      await mirrorWorkspaceCredit(tx, current)
      return current
    }, CREDIT_TRANSACTION_OPTIONS)
  }
}
