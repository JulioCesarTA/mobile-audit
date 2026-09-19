import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { PortabilityService, DeviceSpec } from './portability.service';

@Controller('portability')
export class PortabilityController {
  constructor(private readonly service: PortabilityService) {}

  @Get('status')
  status() {
    return this.service.status();
  }

  @Get('devices')
  devices() {
    return this.service.listDeviceCatalog();
  }

  @Post('apk/:apkId')
  analyzeFromApk(@Param('apkId') apkId: string, @Body() body: { devices?: DeviceSpec[] }) {
    return this.service.analyzeFromApk(apkId, body?.devices);
  }

  @Get('apk/:apkId/static')
  analyzeStatic(@Param('apkId') apkId: string) {
    return this.service.analyzeStatic(apkId);
  }
}
