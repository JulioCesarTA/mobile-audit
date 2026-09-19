import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { FtlService } from './ftl.service';

@Controller('firebase-test-lab')
export class FtlController {
  constructor(private readonly service: FtlService) {}

  @Get('status')
  status() {
    return this.service.status();
  }

  @Get('devices')
  devices() {
    return this.service.listDeviceCatalog();
  }

  @Post('run/:apkId')
  run(@Param('apkId') apkId: string, @Body() body: { devices: { model: string; version: string }[] }) {
    return this.service.runRoboTest(apkId, body.devices || []);
  }
}
