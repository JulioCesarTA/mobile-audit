import { Body, Controller, Get, Post } from '@nestjs/common';
import { FridaService } from './frida.service';

@Controller('frida')
export class FridaController {
  constructor(private readonly service: FridaService) {}

  @Get('status')
  status() {
    return this.service.status();
  }

  @Post('ssl-bypass')
  runBypass(@Body() body: { packageName: string; durationSeconds?: number }) {
    return this.service.runSslPinningBypass(body.packageName, body.durationSeconds);
  }
}
