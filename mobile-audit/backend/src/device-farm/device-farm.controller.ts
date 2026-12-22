import { Body, Controller, Get, NotFoundException, Optional, Param, Post, Req, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { DeviceFarmService } from './device-farm.service';
import { HistoryService } from '../history/history.service';
import { ApkService } from '../apk/apk.service';
import { OptionalJwtGuard } from '../auth/optional-jwt.guard';

@Controller('device-farm')
export class DeviceFarmController {
  constructor(
    private readonly service: DeviceFarmService,
    @Optional() private readonly history?: HistoryService,
    @Optional() private readonly apks?: ApkService,
  ) {}

  @Get('status')
  status() {
    return this.service.status();
  }

  @Get('devices')
  listDevices() {
    return this.service.listDevices();
  }

  @Post('apk/:apkId')
  @UseGuards(OptionalJwtGuard)
  async run(@Param('apkId') apkId: string, @Body() body: { flowYaml: string; deviceArns?: string[] }, @Req() req: any) {
    const result: any = await this.service.run(apkId, body.flowYaml, body.deviceArns);
    let paquete: string | undefined;
    try {
      paquete = (this.apks?.get(apkId) as any)?.manifest?.package;
    } catch {
      paquete = undefined;
    }
    await this.history?.saveDeviceFarmRun(req?.user?.id, paquete, body.flowYaml, result);
    return result;
  }

  @Get('run/:runArn')
  getRun(@Param('runArn') runArn: string) {
    return this.service.getRun(decodeURIComponent(runArn));
  }

  @Get('run/:runArn/devices')
  async getRunDevices(@Param('runArn') runArn: string) {
    const arn = decodeURIComponent(runArn);
    const result = await this.service.getRunDevices(arn);
    await this.history?.saveDeviceFarmDevices(arn, result);
    return result;
  }

  @Get('screenshot/:filename')
  getScreenshot(@Param('filename') filename: string, @Res() res: Response) {
    const filePath = this.service.getScreenshotPath(filename);
    if (!filePath) throw new NotFoundException('Screenshot no encontrado');
    res.sendFile(filePath);
  }
}
