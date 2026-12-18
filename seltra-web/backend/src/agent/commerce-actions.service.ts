import { BadRequestException, HttpException, Injectable } from '@nestjs/common'
import { prisma } from '../db'
import { InvoicesService } from '../invoices/invoices.service'
import { MarketingService } from '../marketing/marketing.service'
import { idempotentUuid, openProposal, type InvoiceProposal, type MessageProposal } from './commerce-actions'

export type ConfirmResult = { ok: true; reply: string; alreadyDone?: boolean }

/**
 * Carries out a proposal the merchant confirmed. Everything that could go wrong is handled here, not in the chat:
 *  - the token must be genuine, unexpired and issued to this merchant, and the store must still be theirs;
 *  - the same proposal can run once: a double tap, a second tab or a retry finds the first result instead of
 *    emailing a customer twice (a database row with an id derived from the proposal, and a lock while it runs).
 */
@Injectable()
export class CommerceActionsService {
  private readonly running = new Set<string>()

  constructor(
    private readonly invoices: InvoicesService,
    private readonly marketing: MarketingService,
  ) {}

  async confirm(authorization: string | undefined, userId: string, token: unknown): Promise<ConfirmResult> {
    const opened = openProposal(token, userId)
    if (!opened) throw new BadRequestException('This request has expired. Ask me again and I’ll prepare it fresh.')
    if (this.running.has(opened.id)) throw new HttpException('This is already being sent.', 409)
    this.running.add(opened.id)
    try {
      const { proposal } = opened
      const store = await prisma.tenant.findFirst({ where: { id: proposal.tenantId, ownerId: userId }, select: { id: true } })
      if (!store) throw new BadRequestException('That store is no longer in your account.')
      if (proposal.type === 'send_invoice') return await this.sendInvoice(authorization, opened.id, proposal)
      if (proposal.type === 'message_customers') return await this.messageCustomers(authorization, opened.id, proposal)
      throw new BadRequestException('I don’t know how to do that one.')
    } finally {
      this.running.delete(opened.id)
    }
  }

  private async sendInvoice(authorization: string | undefined, proposalId: string, proposal: InvoiceProposal): Promise<ConfirmResult> {
    const invoice = await this.invoices.create(authorization, {
      tenantId: proposal.tenantId,
      customerName: proposal.customerName,
      customerEmail: proposal.customerEmail,
      items: proposal.items.map((item) => ({ description: item.description, quantity: item.quantity, unitPrice: item.unitPrice })),
    }, { id: idempotentUuid(proposalId, 'invoice') })
    const sent = await this.invoices.send(authorization, invoice.id, proposal.tenantId)
    const number = (sent as { number?: string }).number ?? invoice.number
    if ((sent as { alreadySent?: boolean }).alreadySent) return { ok: true, alreadyDone: true, reply: `Invoice ${number} to ${proposal.customerEmail} was already sent, so I didn’t send it again.` }
    return { ok: true, reply: `Sent. Invoice ${number} (${proposal.currency} ${proposal.total}) is on its way to ${proposal.customerEmail}. You can follow it on the Invoices page.` }
  }

  private async messageCustomers(authorization: string | undefined, proposalId: string, proposal: MessageProposal): Promise<ConfirmResult> {
    const lines: string[] = []
    let anyNew = false
    let anyDone = false
    for (const channel of proposal.channels) {
      const result = await this.marketing.send(authorization, {
        tenantId: proposal.tenantId,
        channel,
        audience: 'bulk',
        subject: channel === 'email' ? proposal.subject : undefined,
        message: proposal.message,
      }, { messageId: idempotentUuid(proposalId, `message:${channel}`) })
      const label = channel === 'sms' ? 'SMS' : 'email'
      if ((result as { alreadySent?: boolean }).alreadySent) { anyDone = true; lines.push(`The ${label} was already sent.`); continue }
      anyNew = true
      lines.push(`${label === 'SMS' ? 'SMS' : 'Email'}: ${result.sent} of ${result.recipientCount} delivered${result.failed ? `, ${result.failed} failed` : ''}.`)
    }
    return { ok: true, alreadyDone: anyDone && !anyNew, reply: `${anyNew ? 'Done. ' : ''}${lines.join(' ')} You can see it on the Marketing page.` }
  }
}
