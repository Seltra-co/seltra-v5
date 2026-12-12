import { Type } from 'class-transformer'
import { IsArray, IsEmail, IsInt, IsObject, IsOptional, IsString, Max, MaxLength, Min, ValidateNested } from 'class-validator'

export class StorefrontLineDto {
  @IsString()
  productId!: string

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  quantity!: number
}

export class StorefrontDeliveryDto {
  @IsOptional() @IsString() @MaxLength(120)
  town?: string

  @IsOptional() @IsString() @MaxLength(500)
  address?: string
}

export class StorefrontCheckoutDto {
  @IsEmail()
  @MaxLength(254)
  customerEmail!: string

  @IsOptional()
  @IsString()
  @MaxLength(120)
  customerName?: string

  @IsOptional()
  @IsString()
  @MaxLength(40)
  customerPhone?: string

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => StorefrontLineDto)
  items!: StorefrontLineDto[]

  @IsOptional()
  @IsString()
  @MaxLength(2048)
  callbackUrl?: string

  /** Where the order goes. The server prices delivery from the store's own rules and this address, never from a client-sent fee. */
  @IsOptional()
  @ValidateNested()
  @Type(() => StorefrontDeliveryDto)
  delivery?: StorefrontDeliveryDto

  /** Some generated apps send their own order details along; accepted and not used for pricing. */
  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>
}

export class StorefrontConfirmDto {
  @IsString()
  @MaxLength(200)
  reference!: string
}
