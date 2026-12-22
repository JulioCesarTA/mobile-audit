import { Controller, Get, NotFoundException, Param, Post, Body, Optional, Req, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { FunctionalTestService } from './functional-test.service';
import { HistoryService } from '../history/history.service';
import { OptionalJwtGuard } from '../auth/optional-jwt.guard';

@Controller('functional-test')
export class FunctionalTestController {
  constructor(
    private readonly service: FunctionalTestService,
    @Optional() private readonly history?: HistoryService,
  ) {}

  @Get('status')
  status() {
    return this.service.status();
  }

  @Get('devices')
  devices() {
    return this.service.listDevices();
  }

  // Con sesión iniciada, cada prueba queda en el historial del usuario (lo leen los reportes).
  @Post('apk/:apkId')
  @UseGuards(OptionalJwtGuard)
  async run(@Param('apkId') apkId: string, @Body() body: { flowYaml?: string }, @Req() req: any) {
    const result = await this.service.runSmokeTest(apkId, body?.flowYaml);
    await this.history?.saveFunctional(req?.user?.id, body?.flowYaml, result);
    return result;
  }

  @Post('apk/:apkId/multi')
  @UseGuards(OptionalJwtGuard)
  async runMulti(@Param('apkId') apkId: string, @Body() body: { flowYaml?: string }, @Req() req: any) {
    const result = await this.service.runOnAllConnectedDevices(apkId, body?.flowYaml);
    await this.history?.savePortabilityUsb(req?.user?.id, body?.flowYaml, result);
    return result;
  }

  @Get('screenshot/:filename')
  getScreenshot(@Param('filename') filename: string, @Res() res: Response) {
    const filePath = this.service.getScreenshotPath(filename);
    if (!filePath) throw new NotFoundException('Screenshot no encontrado');
    res.sendFile(filePath);
  }
}
