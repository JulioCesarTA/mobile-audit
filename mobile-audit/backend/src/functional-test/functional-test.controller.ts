import { Controller, Get, NotFoundException, Param, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { FunctionalTestService } from './functional-test.service';

@Controller('functional-test')
export class FunctionalTestController {
  constructor(private readonly service: FunctionalTestService) {}

  @Post('apk/:apkId')
  run(@Param('apkId') apkId: string, @Query('wait') wait?: string) {
    return this.service.runSmokeTest(apkId, wait ? Number(wait) : undefined);
  }

  @Get('screenshot/:filename')
  getScreenshot(@Param('filename') filename: string, @Res() res: Response) {
    const filePath = this.service.getScreenshotPath(filename);
    if (!filePath) throw new NotFoundException('Screenshot no encontrado');
    res.sendFile(filePath);
  }
}
