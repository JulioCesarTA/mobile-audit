import { Injectable, Logger } from '@nestjs/common';
import { exec } from 'child_process';
import { promisify } from 'util';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { ApkService } from '../apk/apk.service';

const execAsync = promisify(exec);

/**
 * Métricas de rendimiento reales leídas de un dispositivo/emulador Android conectado por adb:
 * CPU, memoria, renderizado (frames/jank) y batería. No son estimaciones: son los mismos
 * comandos `dumpsys` que usa Android Studio Profiler internamente.
 *
 * Limitación honesta: la atribución de consumo de batería POR APP requiere una ventana de
 * medición larga (resetear batterystats, usar la app un rato, volver a medir) porque Android
 * no expone un "batería gastada ahora mismo por esta app" instantáneo. Acá se ofrece esa opción
 * como un modo aparte (`measureBatteryDelta`) en vez de inventar un número.
 */
@Injectable()
export class PerformanceService {
  private readonly logger = new Logger(PerformanceService.name);
  private adbPathCache: string | null = null;

  constructor(private readonly apkService: ApkService) {}

  private async resolveAdb(): Promise<string | null> {
    if (this.adbPathCache) return this.adbPathCache;
    const candidates = [
      process.env.ADB_PATH,
      'adb',
      path.join(os.homedir(), 'AppData', 'Local', 'Android', 'Sdk', 'platform-tools', 'adb.exe'),
      path.join(os.homedir(), 'Library', 'Android', 'sdk', 'platform-tools', 'adb'),
      '/usr/local/bin/adb',
    ].filter(Boolean) as string[];

    for (const candidate of candidates) {
      try {
        await execAsync(`"${candidate}" version`);
        this.adbPathCache = candidate;
        return candidate;
      } catch {
        // siguiente candidato
      }
    }
    return null;
  }

  async status() {
    const adb = await this.resolveAdb();
    if (!adb) {
      return { available: false, message: 'No se encontró adb. Instalá Android Platform Tools (ver README).' };
    }
    try {
      const { stdout } = await execAsync(`"${adb}" devices`);
      const connected = stdout
        .split('\n')
        .slice(1)
        .map((l) => l.trim())
        .filter((l) => l.endsWith('device'));
      return { available: true, deviceConnected: connected.length > 0, devices: connected };
    } catch (err: any) {
      return { available: true, error: err.message };
    }
  }

  async measure(packageName: string) {
    const adb = await this.resolveAdb();
    if (!adb) {
      return { available: false, message: 'No se encontró adb. Instalá Android Platform Tools (ver README).' };
    }

    const [cpu, memory, rendering, battery, network] = await Promise.all([
      this.getCpu(adb, packageName),
      this.getMemory(adb, packageName),
      this.getRendering(adb, packageName),
      this.getBattery(adb),
      this.getNetwork(adb, packageName),
    ]);

    return { available: true, packageName, cpu, memory, rendering, battery, network };
  }

  async measureFromApk(apkId: string) {
    const apk = this.apkService.get(apkId);
    return this.measure(apk.manifest?.package);
  }

  private async safeExec(adb: string, cmd: string): Promise<string> {
    try {
      const { stdout } = await execAsync(`"${adb}" shell ${cmd}`, { maxBuffer: 1024 * 1024 * 10 });
      return stdout;
    } catch (err: any) {
      return `ERROR: ${err.message}`;
    }
  }

  private async getCpu(adb: string, packageName: string) {
    const raw = await this.safeExec(adb, 'dumpsys cpuinfo');
    const line = raw.split('\n').find((l) => l.includes(packageName));
    if (!line) {
      return { raw: null, percent: null, note: 'La app no aparece en el snapshot de CPU (puede no estar corriendo en este momento).' };
    }
    const match = line.match(/([\d.]+)%/);
    return { percent: match ? Number(match[1]) : null, raw: line.trim() };
  }

  private async getMemory(adb: string, packageName: string) {
    const raw = await this.safeExec(adb, `dumpsys meminfo ${packageName}`);
    const totalPssMatch = raw.match(/TOTAL(?:\s+PSS)?:?\s+(\d+)/i);
    return {
      totalPssKb: totalPssMatch ? Number(totalPssMatch[1]) : null,
      note: totalPssMatch ? null : 'No se pudo parsear meminfo; puede que la app no esté corriendo.',
    };
  }

  /** Frames renderizados, jank (frames que tardaron demasiado) y percentiles de tiempo de frame. */
  private async getRendering(adb: string, packageName: string) {
    await this.safeExec(adb, `dumpsys gfxinfo ${packageName} reset`);
    // Damos una ventana breve para que, si la app está en pantalla, acumule frames.
    await new Promise((r) => setTimeout(r, 3000));
    const raw = await this.safeExec(adb, `dumpsys gfxinfo ${packageName}`);

    const totalFramesMatch = raw.match(/Total frames rendered:\s*(\d+)/i);
    const jankyMatch = raw.match(/Janky frames:\s*(\d+)\s*\(([\d.]+)%\)/i);
    const p50 = raw.match(/50th percentile:\s*(\d+)ms/i);
    const p90 = raw.match(/90th percentile:\s*(\d+)ms/i);
    const p95 = raw.match(/95th percentile:\s*(\d+)ms/i);
    const p99 = raw.match(/99th percentile:\s*(\d+)ms/i);

    const totalFrames = totalFramesMatch ? Number(totalFramesMatch[1]) : 0;
    if (!totalFramesMatch || totalFrames === 0) {
      return {
        available: false,
        totalFrames,
        note: 'Sin frames registrados todavía: la app debe estar visible en pantalla un rato (no recién lanzada ni en background) para que Android acumule datos de renderizado. Abrí la app, interactuá un poco, y volvé a medir.',
      };
    }

    return {
      available: true,
      totalFrames,
      jankyFrames: jankyMatch ? Number(jankyMatch[1]) : 0,
      jankyPercent: jankyMatch ? Number(jankyMatch[2]) : 0,
      frameTimeMs: {
        p50: p50 ? Number(p50[1]) : null,
        p90: p90 ? Number(p90[1]) : null,
        p95: p95 ? Number(p95[1]) : null,
        p99: p99 ? Number(p99[1]) : null,
      },
      recommendation:
        jankyMatch && Number(jankyMatch[2]) > 5
          ? `${jankyMatch[2]}% de frames "jank" (tardaron más de 16ms): la UI se va a sentir trabada en ese tramo. Revisar trabajo pesado en el hilo principal.`
          : 'Renderizado fluido, sin señales relevantes de jank.',
    };
  }

  private async getBattery(adb: string) {
    const raw = await this.safeExec(adb, 'dumpsys battery');
    const level = raw.match(/level:\s*(\d+)/i);
    const status = raw.match(/status:\s*(\d+)/i);
    const statusMap: Record<string, string> = { '1': 'desconocido', '2': 'cargando', '3': 'descargando', '4': 'no cargando', '5': 'full' };
    return {
      levelPercent: level ? Number(level[1]) : null,
      status: status ? statusMap[status[1]] || status[1] : null,
      note: 'Nivel instantáneo del dispositivo/emulador, no consumo atribuido a una app específica (ver measureBatteryDelta para eso).',
    };
  }

  private async getNetwork(adb: string, packageName: string) {
    const uidRaw = await this.safeExec(adb, `dumpsys package ${packageName} | grep userId=`);
    const uidMatch = uidRaw.match(/userId=(\d+)/);
    if (!uidMatch) {
      return { available: false, note: 'No se pudo determinar el UID de la app para medir tráfico de red.' };
    }
    const uid = uidMatch[1];
    const raw = await this.safeExec(adb, `dumpsys netstats detail`);
    const uidBlockRegex = new RegExp(`uid=${uid}[\\s\\S]{0,300}?rxBytes=(\\d+)[\\s\\S]{0,50}?txBytes=(\\d+)`);
    const match = raw.match(uidBlockRegex);
    if (!match) {
      return {
        available: false,
        uid,
        note: 'No se encontraron contadores de red para esta app en este snapshot (puede que todavía no haya transmitido datos).',
      };
    }
    return { available: true, uid, rxBytes: Number(match[1]), txBytes: Number(match[2]) };
  }

  /**
   * Mide consumo de batería atribuido a una app específica de forma correcta: resetea las
   * estadísticas, deja correr la app `durationSeconds`, y mide la diferencia. Esto es lo que
   * realmente hace falta para un número de batería confiable, a diferencia de un snapshot único.
   */
  async measureBatteryDelta(packageName: string, durationSeconds = 30) {
    const adb = await this.resolveAdb();
    if (!adb) return { available: false, message: 'No se encontró adb.' };

    await this.safeExec(adb, 'dumpsys batterystats --reset');
    await new Promise((r) => setTimeout(r, durationSeconds * 1000));
    const raw = await this.safeExec(adb, `dumpsys batterystats ${packageName}`);

    const estimatedMatch = raw.match(/Estimated power use[\s\S]*?Uid [^:]*:\s*([\d.]+)/i);
    return {
      available: true,
      packageName,
      durationSeconds,
      estimatedMah: estimatedMatch ? Number(estimatedMatch[1]) : null,
      note: estimatedMatch
        ? null
        : 'No se pudo extraer un valor de consumo estimado; en emuladores esta métrica suele no estar disponible (batterystats depende de sensores de hardware reales). Es más confiable en un dispositivo físico.',
      raw: raw.slice(0, 2000),
    };
  }
}
