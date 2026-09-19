import { Body, Controller, Param, Post } from '@nestjs/common';
import { LoadTestService, LoadTestOptions } from './load-test.service';

@Controller('load-test')
export class LoadTestController {
  constructor(private readonly service: LoadTestService) {}

  @Post('apk/:apkId')
  runOnApk(@Param('apkId') apkId: string, @Body() options: LoadTestOptions) {
    return this.service.runAgainstApk(apkId, options);
  }

  @Post('run')
  run(@Body() body: { url: string } & LoadTestOptions) {
    return this.service.run(body.url, body);
  }
}
