//seltra-web/backend/src/payment/payout.dto.ts
import { Type } from 'class-transformer'
import { IsOptional, IsString, MaxLength } from 'class-validator'

// The global ValidationPipe runs with whitelist + forbidNonWhitelisted, which rejects every property that carries no
// validation metadata. Every field the dashboard sends must be declared here with a decorator.
// Presence and meaning are checked in PaymentService, so the messages a merchant reads stay in plain words.

export class ValidatePayoutDto {
  @IsOptional() @IsString() @MaxLength(64)
  tenantId?: string
  @IsOptional() @IsString() @MaxLength(20)
  method?: string
  @IsOptional() @IsString() @MaxLength(40)
  providerCode?: string
  @IsOptional() @IsString() @MaxLength(40)
  account?: string
}

export class RequestDisbursementDto {
  @IsOptional() @IsString() @MaxLength(64)
  tenantId?: string
  @IsOptional() @Type(() => String) @IsString() @MaxLength(20)
  amount?: string
}

export class ConfirmDisbursementDto {
  @IsOptional() @IsString() @MaxLength(64)
  tenantId?: string
  @IsOptional() @IsString() @MaxLength(64)
  disbursementId?: string
  @IsOptional() @IsString() @MaxLength(12)
  otp?: string
}
