import { Controller, Get, Param, Post } from '@nestjs/common';
import { MobsfService } from './mobsf.service';

@Controller('mobsf')
export class MobsfController {
  constructor(private readonly service: MobsfService) {}

  @Get('status')
  status() {
    return this.service.status();
  }

  @Post('scan/:apkId')
  scan(@Param('apkId') apkId: string) {
    return this.service.scanApk(apkId);
  }
}
