import { BadRequestException, Body, Controller, Post, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ReportsService } from './reports.service';

@Controller('reports')
@UseGuards(JwtAuthGuard)
export class ReportsController {
  constructor(private readonly reportsService: ReportsService) {}

  @Post('query')
  query(@Req() req: any, @Body() body: { text?: string; desde?: string; hasta?: string }) {
    if (!body?.text?.trim()) throw new BadRequestException('Falta el texto del pedido.');
    return this.reportsService.generateReport(req.user.id, body.text, body.desde, body.hasta);
  }
}
