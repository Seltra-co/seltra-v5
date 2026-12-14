import { Module } from '@nestjs/common'
import { JwtModule } from '@nestjs/jwt'
import { InsightsController } from './insights.controller'
import { InsightsService } from './insights.service'

@Module({
  imports: [JwtModule.register({ secret: process.env.JWT_SECRET || 'change-me' })],
  controllers: [InsightsController],
  providers: [InsightsService],
})
export class InsightsModule {}
