import { Controller, Get } from '@nestjs/common'
import { ShowcaseService } from './showcase.service'

/** Public: the marketing site lists live stores from here. No sign-in, no private fields. */
@Controller('showcase')
export class ShowcaseController {
  constructor(private readonly showcase: ShowcaseService) {}

  @Get('stores')
  async stores() {
    return { stores: await this.showcase.publishedStores() }
  }
}
