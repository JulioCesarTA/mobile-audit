import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { SecurityService } from './security.service';

@Controller('security')
export class SecurityController {
  constructor(private readonly service: SecurityService) {}

  @Get('apk/:apkId')
  scanApk(@Param('apkId') apkId: string) {
    return this.service.scanApk(apkId);
  }

  @Post('scan')
  scanUrls(@Body() body: { urls: string[] }) {
    return this.service.scanUrls(body.urls || []);
  }

  @Get('nuclei')
  nuclei(@Query('url') url: string) {
    return this.service.runNuclei(url);
  }

  @Get('sqlmap')
  sqlmap(@Query('url') url: string) {
    return this.service.runSqlmap(url);
  }
}
