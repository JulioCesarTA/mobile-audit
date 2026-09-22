import { Body, Controller, Get, NotFoundException, Param, Post, Res } from '@nestjs/common';
import type { Response } from 'express';
import { DeviceFarmService } from './device-farm.service';

@Controller('device-farm')
export class DeviceFarmController {
  constructor(private readonly service: DeviceFarmService) {}

  @Get('status')
  status() {
    return this.service.status();
  }

  @Get('devices')
  listDevices() {
    return this.service.listDevices();
  }

  @Post('apk/:apkId')
  run(@Param('apkId') apkId: string, @Body() body: { flowYaml: string; deviceArns?: string[] }) {
    return this.service.run(apkId, body.flowYaml, body.deviceArns);
  }

  @Get('run/:runArn')
  getRun(@Param('runArn') runArn: string) {
    return this.service.getRun(decodeURIComponent(runArn));
  }

  @Get('run/:runArn/devices')
  getRunDevices(@Param('runArn') runArn: string) {
    return this.service.getRunDevices(decodeURIComponent(runArn));
  }

  @Get('screenshot/:filename')
  getScreenshot(@Param('filename') filename: string, @Res() res: Response) {
    const filePath = this.service.getScreenshotPath(filename);
    if (!filePath) throw new NotFoundException('Screenshot no encontrado');
    res.sendFile(filePath);
  }
}
