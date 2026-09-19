import { Controller, Get, Param, Query } from '@nestjs/common';
import { PerformanceService } from './performance.service';

@Controller('performance')
export class PerformanceController {
  constructor(private readonly service: PerformanceService) {}

  @Get('status')
  status() {
    return this.service.status();
  }

  @Get('apk/:apkId')
  measureFromApk(@Param('apkId') apkId: string, @Query('duration') duration?: string) {
    return this.service.measureFromApk(apkId, duration ? Number(duration) : undefined);
  }

  @Get('package/:packageName')
  measure(@Param('packageName') packageName: string, @Query('duration') duration?: string) {
    return this.service.measure(packageName, duration ? Number(duration) : undefined);
  }
}
