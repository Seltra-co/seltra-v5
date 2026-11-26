//seltra-web/backend/src/careers/careers.controller.ts
import { Body, Controller, HttpCode, Post } from '@nestjs/common'
import { CareersService, type CareerApplicationInput, type CareerAssessmentInput } from './careers.service'

@Controller('careers')
export class CareersController {
  constructor(private readonly careers: CareersService) {}

  @Post('applications')
  @HttpCode(200)
  submitApplication(@Body() body: CareerApplicationInput) {
    return this.careers.submitApplication(body ?? {})
  }

  @Post('assessments')
  @HttpCode(200)
  submitAssessment(@Body() body: CareerAssessmentInput) {
    return this.careers.submitAssessment(body ?? {})
  }
}
