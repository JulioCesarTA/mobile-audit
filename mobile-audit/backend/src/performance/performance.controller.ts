import { Controller, Get, Param, Post, Query } from '@nestjs/common';
import { PerformanceService } from './performance.service';

@Controller('performance')
export class PerformanceController {
  constructor(private readonly service: PerformanceService) {}

  @Get('status')
  status() {
    return this.service.status();
  }

  @Get('apk/:apkId')
  measureFromApk(@Param('apkId') apkId: string) {
    return this.service.measureFromApk(apkId);
  }

  @Get('package/:packageName')
  measure(@Param('packageName') packageName: string) {
    return this.service.measure(packageName);
  }

  @Post('battery-delta/:packageName')
  batteryDelta(@Param('packageName') packageName: string, @Query('duration') duration?: string) {
    return this.service.measureBatteryDelta(packageName, duration ? Number(duration) : undefined);
  }
}
