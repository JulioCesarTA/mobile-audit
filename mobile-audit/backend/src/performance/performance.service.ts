import { Injectable, Logger } from '@nestjs/common';
import { exec, execFile, spawn } from 'child_process';
import { promisify } from 'util';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import * as crypto from 'crypto';
import { ApkService } from '../apk/apk.service';

const execAsync = promisify(exec);
const execFileAsync = promisify(execFile);
const TRACES_DIR = path.join(process.cwd(), 'uploads', 'traces');

/**
 * Rendimiento medido con Perfetto (https://perfetto.dev), el motor de tracing de sistema que usa
 * Google internamente (y que alimenta el Profiler de Android Studio). A diferencia de un
 * snapshot con `dumpsys` (una foto de un instante), Perfetto graba una TRAZA continua durante
 * toda la ventana de medición: CPU, memoria y (si el dispositivo lo soporta) frames de
 * renderizado, todo en la misma línea de tiempo, consultable después con SQL.
 *
 * Flujo real:
 *   1. Arma un config de Perfetto en texto (qué fuentes de datos grabar) y se lo manda a
 *      `adb shell perfetto -c - --txt -o <archivo>` por stdin.
 *   2. Espera `durationSeconds` mientras la traza se graba en el dispositivo.
 *   3. Baja la traza con `adb pull`.
 *   4. Levanta `trace_processor_shell` (binario oficial de Perfetto) en modo servidor HTTP
 *      (`-D`, puerto 9001) y le hace consultas SQL por HTTP para extraer CPU, memoria y frames.
 */
@Injectable()
export class PerformanceService {
  private readonly logger = new Logger(PerformanceService.name);
  private adbPathCache: string | null = null;

  constructor(private readonly apkService: ApkService) {
    if (!fs.existsSync(TRACES_DIR)) fs.mkdirSync(TRACES_DIR, { recursive: true });
  }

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

  private resolveTraceProcessor(): string {
    // Se descarga una sola vez y queda versionado junto al proyecto (ver tools/perfetto/README.md).
    const win = path.join(process.cwd(), 'tools', 'perfetto', 'trace_processor_shell.exe');
    const posix = path.join(process.cwd(), 'tools', 'perfetto', 'trace_processor_shell');
    return fs.existsSync(win) ? win : posix;
  }

  async status() {
    const adb = await this.resolveAdb();
    const tpPath = this.resolveTraceProcessor();
    const hasTraceProcessor = fs.existsSync(tpPath);
    if (!adb) {
      return { available: false, message: 'No se encontró adb. Instalá Android Platform Tools (ver README).' };
    }
    if (!hasTraceProcessor) {
      return {
        available: false,
        message: `No se encontró trace_processor_shell en ${tpPath}. Bajalo de https://get.perfetto.dev/trace_processor (ver tools/perfetto/README.md).`,
      };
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

  async measureFromApk(apkId: string, durationSeconds = 10) {
    const apk = this.apkService.get(apkId);
    return this.measure(apk.manifest?.package, durationSeconds);
  }

  async measure(packageName: string, durationSeconds = 10) {
    const adb = await this.resolveAdb();
    const tpPath = this.resolveTraceProcessor();
    if (!adb) return { available: false, message: 'No se encontró adb.' };
    if (!fs.existsSync(tpPath)) {
      return {
        available: false,
        message: `Falta trace_processor_shell en ${tpPath}. Ver tools/perfetto/README.md.`,
      };
    }

    const remoteTrace = `/data/misc/perfetto-traces/mobile-audit-${Date.now()}.pftrace`;
    const localTrace = path.join(TRACES_DIR, `${crypto.randomUUID()}.pftrace`);

    try {
      await this.recordTrace(adb, packageName, remoteTrace, durationSeconds);
      await execAsync(`"${adb}" pull "${remoteTrace}" "${localTrace}"`, { maxBuffer: 1024 * 1024 * 50 });
      await execAsync(`"${adb}" shell rm -f "${remoteTrace}"`).catch(() => {});
    } catch (err: any) {
      return { available: false, error: `Fallo grabando/bajando la traza de Perfetto: ${err.message}` };
    }

    if (!fs.existsSync(localTrace)) {
      return {
        available: false,
        error: 'La traza no se pudo bajar del dispositivo. Revisá que el paquete esté instalado y corriendo.',
      };
    }

    try {
      const metrics = await this.queryTrace(tpPath, localTrace, packageName);
      return { available: true, packageName, durationSeconds, ...metrics };
    } finally {
      fs.unlink(localTrace, () => {});
    }
  }

  /** Arma el config de Perfetto y dispara la grabación en el dispositivo. */
  private recordTrace(adb: string, packageName: string, remotePath: string, durationSeconds: number): Promise<void> {
    const durationMs = durationSeconds * 1000;
    const config = `
buffers: { size_kb: 65536 fill_policy: DISCARD }
buffers: { size_kb: 8192 fill_policy: DISCARD }
data_sources: {
  config {
    name: "linux.process_stats"
    process_stats_config { scan_all_processes_on_start: true proc_stats_poll_ms: 1000 }
  }
}
data_sources: { config { name: "linux.sys_stats" sys_stats_config { stat_period_ms: 1000 stat_counters: STAT_CPU_TIMES stat_counters: STAT_FORK_COUNT } } }
data_sources: { config { name: "android.surfaceflinger.frametimeline" } }
data_sources: {
  config {
    name: "linux.ftrace"
    ftrace_config {
      ftrace_events: "sched/sched_switch"
      ftrace_events: "sched/sched_process_exit"
      ftrace_events: "power/suspend_resume"
      atrace_categories: "gfx"
      atrace_categories: "view"
      atrace_categories: "sched"
      atrace_apps: "${packageName}"
    }
  }
}
duration_ms: ${durationMs}
`;

    return new Promise((resolve, reject) => {
      const proc = spawn(adb, ['shell', 'perfetto', '-c', '-', '--txt', '-o', remotePath]);
      let stderr = '';
      proc.stderr.on('data', (d) => (stderr += d.toString()));
      proc.stdin.write(config);
      proc.stdin.end();

      const timeout = setTimeout(() => {
        proc.kill();
        reject(new Error('Timeout esperando a que Perfetto termine de grabar.'));
      }, durationMs + 20000);

      proc.on('close', (code) => {
        clearTimeout(timeout);
        if (code === 0) resolve();
        else reject(new Error(`perfetto salió con código ${code}: ${stderr.slice(0, 500)}`));
      });
      proc.on('error', (err) => {
        clearTimeout(timeout);
        reject(err);
      });
    });
  }

  /**
   * Corre las tres consultas contra la traza. Usa el subcomando `query` de trace_processor_shell
   * (`tp query trace.pb "SELECT ..."`), que imprime el resultado como CSV en stdout — mucho más
   * simple y confiable de parsear que la API HTTP del binario, que devuelve protobuf binario
   * (`application/x-protobuf`) y no JSON, algo que solo se descubre probándolo con curl.
   */
  private async queryTrace(tpPath: string, tracePath: string, packageName: string) {
    const [cpu, memory, frames] = await Promise.all([
      this.queryCpu(tpPath, tracePath, packageName),
      this.queryMemory(tpPath, tracePath, packageName),
      this.queryFrames(tpPath, tracePath, packageName),
    ]);
    return { cpu, memory, rendering: frames };
  }

  /**
   * Ejecuta una consulta SQL contra la traza y devuelve las filas como objetos {columna: valor}.
   * Usa `execFile` (no `exec`) para pasarle la SQL como un argumento de proceso real, sin pasar
   * por `cmd.exe` — `exec` en Windows corre todo a través de la shell, que corrompe strings con
   * saltos de línea o comillas embebidas (justo lo que tienen nuestras queries multilínea).
   */
  private async runSql(tpPath: string, tracePath: string, sql: string): Promise<any[]> {
    const { stdout } = await execFileAsync(tpPath, ['query', tracePath, sql], {
      maxBuffer: 1024 * 1024 * 20,
    });
    return this.parseCsv(stdout);
  }

  private parseCsv(csv: string): any[] {
    const lines = csv.trim().split('\n').filter(Boolean);
    if (lines.length < 1) return [];
    const parseLine = (line: string) =>
      line
        .split(',')
        .map((cell) => cell.trim().replace(/^"|"$/g, ''));
    const headers = parseLine(lines[0]);
    return lines.slice(1).map((line) => {
      const values = parseLine(line);
      const row: Record<string, any> = {};
      headers.forEach((h, i) => (row[h] = values[i] === '[NULL]' ? null : values[i]));
      return row;
    });
  }

  private async queryCpu(tpPath: string, tracePath: string, packageName: string) {
    try {
      const rows = await this.runSql(
        tpPath,
        tracePath,
        `SELECT SUM(sched_slice.dur) AS total_cpu_ns, COUNT(*) AS slice_count
         FROM sched_slice
         JOIN thread USING(utid)
         JOIN process USING(upid)
         WHERE process.name = '${packageName}'`,
      );
      const totalNs = rows[0]?.total_cpu_ns;
      if (!totalNs) {
        return { available: false, note: 'Sin actividad de CPU registrada para este paquete durante la traza.' };
      }
      return { available: true, totalCpuMs: Math.round(Number(totalNs) / 1e6) };
    } catch (err: any) {
      return { available: false, note: `No se pudo consultar CPU: ${err.message}` };
    }
  }

  private async queryMemory(tpPath: string, tracePath: string, packageName: string) {
    try {
      const rows = await this.runSql(
        tpPath,
        tracePath,
        `SELECT MAX(counter.value) AS max_rss_bytes
         FROM counter
         JOIN process_counter_track ON counter.track_id = process_counter_track.id
         JOIN process USING(upid)
         WHERE process.name = '${packageName}' AND process_counter_track.name = 'mem.rss'`,
      );
      const maxRss = rows[0]?.max_rss_bytes;
      if (!maxRss) {
        return { available: false, note: 'Sin contador de memoria (mem.rss) para este paquete en la traza.' };
      }
      return { available: true, maxRssMb: Number((Number(maxRss) / 1024 / 1024).toFixed(1)) };
    } catch (err: any) {
      return { available: false, note: `No se pudo consultar memoria: ${err.message}` };
    }
  }

  private async queryFrames(tpPath: string, tracePath: string, packageName: string) {
    try {
      const rows = await this.runSql(
        tpPath,
        tracePath,
        `SELECT COUNT(*) AS total_frames,
                SUM(CASE WHEN afl.dur > efl.dur THEN 1 ELSE 0 END) AS janky_frames
         FROM actual_frame_timeline_slice afl
         JOIN expected_frame_timeline_slice efl ON afl.surface_frame_token = efl.surface_frame_token
         JOIN process USING(upid)
         WHERE process.name = '${packageName}'`,
      );
      const total = Number(rows[0]?.total_frames || 0);
      if (!total) {
        return {
          available: false,
          note: 'Sin datos de frame timeline (requiere la app visible en pantalla y un dispositivo/emulador que soporte esa fuente de datos de Perfetto).',
        };
      }
      const janky = Number(rows[0]?.janky_frames || 0);
      return { available: true, totalFrames: total, jankyFrames: janky, jankyPercent: Number(((janky / total) * 100).toFixed(1)) };
    } catch (err: any) {
      return { available: false, note: `No se pudo consultar frames: ${err.message}` };
    }
  }
}
