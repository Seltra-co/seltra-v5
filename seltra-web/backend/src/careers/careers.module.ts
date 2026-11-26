import { Module } from '@nestjs/common'
import { CareersController } from './careers.controller'
import { CareersService } from './careers.service'
import { ResendService } from '../resend/resend.service'

@Module({
  controllers: [CareersController],
  providers: [CareersService, ResendService],
})
export class CareersModule {}
