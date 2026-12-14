import 'reflect-metadata'
import { ValidationPipe } from '@nestjs/common'
import { ConfirmDisbursementDto, RequestDisbursementDto, ValidatePayoutDto } from '../payment/payout.dto'

// Same settings as main.ts.
const pipe = new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true })
const run = (metatype: new () => object, body: unknown) => pipe.transform(body, { type: 'body', metatype })

describe('payout request bodies', () => {
  it.each([
    ['mobile money', { tenantId: 't1', method: 'mobile_money', providerCode: '1', account: '0240000000' }],
    ['bank', { tenantId: 't1', method: 'bank', providerCode: '300303', account: '0011223344556' }],
  ])('accepts a %s payout account', async (_label, body) => {
    await expect(run(ValidatePayoutDto, body)).resolves.toMatchObject(body)
  })

  it('accepts a disbursement request and its OTP confirmation', async () => {
    await expect(run(RequestDisbursementDto, { tenantId: 't1', amount: 120.5 })).resolves.toMatchObject({ amount: '120.5' })
    await expect(run(ConfirmDisbursementDto, { tenantId: 't1', disbursementId: 'd1', otp: '123456' })).resolves.toMatchObject({ otp: '123456' })
  })

  it('still rejects fields nobody declared', async () => {
    await expect(run(ValidatePayoutDto, { account: '0240000000', balance: 999 })).rejects.toThrow()
  })
})
