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

  @Post('command')
  command(@Body() body: { instruccion?: string; columnas?: string[] }) {
    if (!body?.instruccion?.trim()) throw new BadRequestException('Falta la instrucción.');
    if (!body?.columnas?.length) throw new BadRequestException('Faltan las columnas actuales.');
    return this.reportsService.classifyTableCommand(body.instruccion, body.columnas);
  }
}
