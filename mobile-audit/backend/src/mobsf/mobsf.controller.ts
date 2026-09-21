import { Controller, Get, Post, Param, Res, NotFoundException } from '@nestjs/common';
import { Response } from 'express';
import { MobSfService } from './mobsf.service';

@Controller('mobsf')
export class MobSfController {
  constructor(private readonly mobsfService: MobSfService) {}

  @Get('status')
  async getStatus() {
    return this.mobsfService.getStatus();
  }

  @Post('scan/:apkId')
  async scanApk(@Param('apkId') apkId: string) {
    return this.mobsfService.analyzeApk(apkId);
  }

  @Get('report/:apkId')
  async getReport(@Param('apkId') apkId: string) {
    const report = this.mobsfService.getReport(apkId);
    if (!report) {
      // If not in memory cache yet, run analysis
      return this.mobsfService.analyzeApk(apkId);
    }
    return report;
  }

  @Get('report/:apkId/pdf')
  async downloadPdf(@Param('apkId') apkId: string, @Res() res: Response) {
    const { buffer, contentType, filename } = await this.mobsfService.getPdfBuffer(apkId);
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buffer);
  }

  @Get('report/:apkId/json')
  async downloadJson(@Param('apkId') apkId: string, @Res() res: Response) {
    const report = this.mobsfService.getReport(apkId) || (await this.mobsfService.analyzeApk(apkId));
    const jsonStr = JSON.stringify(report, null, 2);
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename="mobsf-report-${report.packageName}.json"`);
    res.send(jsonStr);
  }

  @Get('report/:apkId/markdown')
  async downloadMarkdown(@Param('apkId') apkId: string, @Res() res: Response) {
    const report = this.mobsfService.getReport(apkId) || (await this.mobsfService.analyzeApk(apkId));
    const md = this.mobsfService.generateMarkdown(report);
    res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="mobsf-report-${report.packageName}.md"`);
    res.send(md);
  }
}
