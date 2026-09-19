import { Controller, Get, Param } from '@nestjs/common';
import { PortabilityService } from './portability.service';

@Controller('portability')
export class PortabilityController {
  constructor(private readonly service: PortabilityService) {}

  @Get(':apkId')
  analyze(@Param('apkId') apkId: string) {
    return this.service.analyze(apkId);
  }
}
