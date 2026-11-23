//backend/src/credits/credits.service.ts
import { HttpException, Injectable } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import { prisma } from '../db'
import { creditAllowanceForPlan, isCreditWindowExpired } from '../common/credit-plan'
import { billableInputTokens, cachedInputCreditRate, creditCost, type ModelRole } from '../ai/model-router'
import { mirrorWorkspaceCredit } from './workspace_credit_mirror'

function canonicalPlan(plan?: string | null) {
  return plan === 'premium' || plan === 'pro' ? 'premium' : 'free'
}

const CREDIT_TRANSACTION_OPTIONS = { maxWait: 10_000, timeout: 20_000 }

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
    const allowance = creditAllowanceForPlan(normalizedPlan)
    let account = await prisma.userCredit.findUnique({ where: { userId } })
    if (!account) {
      try {
        account = await prisma.$transaction(async (tx) => {
          const created = await tx.userCredit.create({ data: { userId, balance: allowance, lifetimeGranted: allowance, windowAllowance: allowance, plan: normalizedPlan } })
          await tx.userCreditLedger.create({ data: { id: randomUUID(), userId, kind: 'grant', delta: allowance, balanceAfter: allowance, meta: { reason: 'initial_user_plan_allowance', tokensPerCredit: 1000 } } })
          await mirrorWorkspaceCredit(tx, created)
          return created
        })
      } catch (error) {
        if (!(typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002')) throw error
        account = await prisma.userCredit.findUnique({ where: { userId } })
      }
    }
    if (!account) throw new Error('Could not initialize the user credit account.')

    const expired = isCreditWindowExpired(account.windowStartedAt)
    const planChanged = account.plan !== normalizedPlan || account.windowAllowance !== allowance
    if (expired || planChanged) {
      account = await this.grant(userId, allowance, expired ? 'daily_utc_reset' : 'plan_allowance_changed', 'reset', normalizedPlan)
    } else {
      await prisma.$transaction((tx) => mirrorWorkspaceCredit(tx, account!))
    }
    return account
  }

  async getAccountSnapshot(userId: string, plan?: string | null) {
    const normalizedPlan = canonicalPlan(plan)
    const allowance = creditAllowanceForPlan(normalizedPlan)
    const account = await prisma.userCredit.findUnique({ where: { userId } })
    if (!account) return this.ensureAccount(userId, normalizedPlan)
    if (isCreditWindowExpired(account.windowStartedAt) || account.plan !== normalizedPlan || account.windowAllowance !== allowance) {
      return this.grant(userId, allowance, isCreditWindowExpired(account.windowStartedAt) ? 'daily_utc_reset' : 'plan_allowance_changed', 'reset', normalizedPlan)
    }
    // Reads for the session/credits UI do not need to rewrite the legacy
    // workspace mirror. Usage commits and plan grants keep that mirror fresh.
    return account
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
          balanceAfter: current.balance, meta: { reason },
        },
      })
      await mirrorWorkspaceCredit(tx, current)
      return current
    }, CREDIT_TRANSACTION_OPTIONS)
  }
}
