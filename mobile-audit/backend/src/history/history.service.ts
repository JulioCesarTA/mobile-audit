import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

/**
 * Guarda en la base el historial de pruebas de cada usuario (flujos YAML, pruebas funcionales con
 * su rendimiento y corridas de portabilidad). Es lo que después lee ReportsService para los
 * reportes por voz o texto. Si falla el guardado, la prueba igual se devuelve al usuario.
 */
@Injectable()
export class HistoryService {
  private readonly logger = new Logger(HistoryService.name);

  constructor(private readonly prisma: PrismaService) {}

  private num(v: any): number | null {
    return typeof v === 'number' && Number.isFinite(v) ? v : null;
  }

  private async flow(userId: string, appPackage: string, content: string) {
    const existente = await this.prisma.yamlFlow.findFirst({
      where: { userId, appPackage, content },
      orderBy: { createdAt: 'desc' },
    });
    return existente ?? this.prisma.yamlFlow.create({ data: { userId, appPackage, content } });
  }

  /** Prueba funcional con Maestro + métricas de Perfetto (HU4 y HU5). */
  async saveFunctional(userId: string | undefined, flowYaml: string | undefined, result: any) {
    if (!userId || !result?.available || !result.packageName) return;
    try {
      const flow = await this.flow(userId, result.packageName, flowYaml?.trim() || `appId: ${result.packageName}`);
      const p = result.performance || {};
      await this.prisma.testRun.create({
        data: {
          userId,
          yamlFlowId: flow.id,
          passed: !!result.passed,
          summary: [result.funcionalidad, result.resultado || result.summary].filter(Boolean).join(': ') || null,
          screenshotUrl: result.screenshot || null,
          startupMs: this.num(p.arranque?.totalTimeMs),
          cpuMs: this.num(p.cpu?.totalCpuMs),
          memoryPeakMb: this.num(p.memoria?.maxRssMb),
          memoryFinalMb: this.num(p.memoria?.pssFinalMb),
          batteryBefore: this.num(p.bateria?.antes),
          batteryAfter: this.num(p.bateria?.despues),
          jankPercent: this.num(p.rendering?.jankyPercent),
        },
      });
    } catch (err: any) {
      this.logger.warn(`No se pudo guardar la prueba funcional en el historial: ${err.message}`);
    }
  }

  /** Portabilidad en los teléfonos conectados por USB (HU6). */
  async savePortabilityUsb(userId: string | undefined, flowYaml: string | undefined, result: any) {
    if (!userId || !result?.available || !Array.isArray(result.devices) || !result.devices.length) return;
    try {
      const paquete = result.devices.find((d: any) => d.packageName)?.packageName || 'desconocido';
      const flow = await this.flow(userId, paquete, flowYaml?.trim() || `appId: ${paquete}`);
      await this.prisma.portabilityRun.create({
        data: {
          userId,
          yamlFlowId: flow.id,
          origin: 'usb',
          devices: {
            create: result.devices.map((d: any) => ({
              deviceName: d.model || d.serial || 'USB',
              tier: 'usb',
              osVersion: d.osVersion || 'Android',
              result: d.passed ? 'PASSED' : 'FAILED',
              screenshotUrl: d.screenshot || null,
            })),
          },
        },
      });
    } catch (err: any) {
      this.logger.warn(`No se pudo guardar la portabilidad USB en el historial: ${err.message}`);
    }
  }

  /** Corrida programada en AWS Device Farm (HU6): se guarda al crearla; los teléfonos, al terminar. */
  async saveDeviceFarmRun(userId: string | undefined, packageName: string | undefined, flowYaml: string, result: any) {
    if (!userId || !result?.available || !result.runArn) return;
    try {
      const paquete = packageName || 'desconocido';
      const flow = await this.flow(userId, paquete, flowYaml?.trim() || `appId: ${paquete}`);
      await this.prisma.portabilityRun.create({
        data: { userId, yamlFlowId: flow.id, origin: 'aws', awsRunArn: result.runArn, consoleUrl: result.consoleUrl || null },
      });
    } catch (err: any) {
      this.logger.warn(`No se pudo guardar la corrida de Device Farm en el historial: ${err.message}`);
    }
  }

  async saveDeviceFarmDevices(runArn: string, result: any) {
    if (!result?.available || !Array.isArray(result.devices)) return;
    const terminados = result.devices.filter((d: any) => d.status === 'COMPLETED');
    if (!terminados.length) return;
    try {
      const run = await this.prisma.portabilityRun.findFirst({ where: { awsRunArn: runArn }, include: { devices: true } });
      if (!run || run.devices.length) return;
      await this.prisma.portabilityDevice.createMany({
        data: terminados.map((d: any) => ({
          portabilityRunId: run.id,
          deviceName: d.device || 'Device Farm',
          tier: d.tier || 'sin gama',
          osVersion: d.os || 'Android',
          result: d.result || d.status,
          deviceMinutes: this.num(d.deviceMinutes),
          screenshotUrl: d.screenshotUrl || null,
        })),
      });
    } catch (err: any) {
      this.logger.warn(`No se pudieron guardar los teléfonos de Device Farm en el historial: ${err.message}`);
    }
  }
}
