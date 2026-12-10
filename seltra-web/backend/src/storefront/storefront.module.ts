import { Module } from '@nestjs/common'
import { OrdersModule } from '../orders/orders.module'
import { PaymentModule } from '../payment/payment.module'
import { StorefrontController } from './storefront.controller'
import { StorefrontService } from './storefront.service'

@Module({ imports: [OrdersModule, PaymentModule], controllers: [StorefrontController], providers: [StorefrontService] })
export class StorefrontModule {}
