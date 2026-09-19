import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { ConnectivityService } from './connectivity.service';

@Controller('connectivity')
export class ConnectivityController {
  constructor(private readonly service: ConnectivityService) {}

  @Get('apk/:apkId')
  analyzeApk(@Param('apkId') apkId: string) {
    return this.service.analyzeApk(apkId);
  }

  @Post('scan')
  analyzeUrls(@Body() body: { urls: string[] }) {
    return this.service.analyzeUrls(body.urls || []);
  }

  @Get('device')
  deviceStatus() {
    return this.service.deviceRadioStatus();
  }
}
