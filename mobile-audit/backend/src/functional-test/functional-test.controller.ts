import { Controller, Get, NotFoundException, Param, Post, Body, Res } from '@nestjs/common';
import type { Response } from 'express';
import { FunctionalTestService } from './functional-test.service';

@Controller('functional-test')
export class FunctionalTestController {
  constructor(private readonly service: FunctionalTestService) {}

  @Get('status')
  status() {
    return this.service.status();
  }

  @Post('apk/:apkId')
  run(@Param('apkId') apkId: string, @Body() body: { flowYaml?: string }) {
    return this.service.runSmokeTest(apkId, body?.flowYaml);
  }

  @Post('apk/:apkId/record')
  startRecording(@Param('apkId') apkId: string) {
    return this.service.startRecording(apkId);
  }

  @Get('record/:recordingId')
  getRecording(@Param('recordingId') recordingId: string) {
    return this.service.getRecording(recordingId);
  }

  @Get('screenshot/:filename')
  getScreenshot(@Param('filename') filename: string, @Res() res: Response) {
    const filePath = this.service.getScreenshotPath(filename);
    if (!filePath) throw new NotFoundException('Screenshot no encontrado');
    res.sendFile(filePath);
  }
}
