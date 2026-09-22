import { Injectable } from '@nestjs/common';
import { exec, execFile, spawn } from 'child_process';
import { promisify } from 'util';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import * as crypto from 'crypto';

const execAsync = promisify(exec);
const execFileAsync = promisify(execFile);
const TRACES_DIR = path.join(process.cwd(), 'uploads', 'traces');

@Injectable()
export class PerformanceService {
  private adbPathCache: string | null = null;

  constructor() {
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
      }
    }
    return null;
  }

  private resolveTraceProcessor(): string {
    const win = path.join(process.cwd(), 'tools', 'perfetto', 'trace_processor_shell.exe');
    const posix = path.join(process.cwd(), 'tools', 'perfetto', 'trace_processor_shell');
    return fs.existsSync(win) ? win : posix;
  }

  private adbBase(adb: string, serial?: string): string {
    return serial ? `"${adb}" -s ${serial}` : `"${adb}"`;
  }

  private async batteryLevel(adb: string, serial?: string): Promise<number | null> {
    try {
      const { stdout } = await execAsync(`${this.adbBase(adb, serial)} shell dumpsys battery`);
      const m = stdout.match(/level:\s*(\d+)/);
      return m ? Number(m[1]) : null;
    } catch {
      return null;
    }
  }

  private async pssMb(adb: string, packageName: string, serial?: string): Promise<number | null> {
    try {
      const { stdout } = await execAsync(`${this.adbBase(adb, serial)} shell dumpsys meminfo ${packageName}`);
      const m = stdout.match(/TOTAL PSS:\s*(\d+)/);
      return m ? Number((Number(m[1]) / 1024).toFixed(1)) : null;
    } catch {
      return null;
    }
  }

  private async measureColdStart(adb: string, packageName: string, serial?: string): Promise<{ available: boolean; totalTimeMs?: number; note?: string }> {
    const base = this.adbBase(adb, serial);
    try {
      const { stdout: resolved } = await execAsync(`${base} shell cmd package resolve-activity --brief ${packageName}`);
      const activity = resolved.trim().split('\n').pop()?.trim();
      if (!activity || !activity.includes('/')) return { available: false, note: 'No se pudo resolver la activity principal.' };
      await execAsync(`${base} shell am force-stop ${packageName}`).catch(() => {});
      const { stdout } = await execAsync(`${base} shell am start -W -n ${activity}`);
      const m = stdout.match(/TotalTime:\s*(\d+)/);
      if (!m) return { available: false, note: 'am start no devolvió TotalTime.' };
      return { available: true, totalTimeMs: Number(m[1]) };
    } catch (err: any) {
      return { available: false, note: `No se pudo medir arranque: ${err.message}` };
    }
  }

  async measureDuringFlow<T>(packageName: string, work: () => Promise<T>, serial?: string): Promise<{ perf: any; result: T }> {
    const adb = await this.resolveAdb();
    const tpPath = this.resolveTraceProcessor();
    if (!adb || !fs.existsSync(tpPath)) {
      const result = await work();
      return { perf: { available: false, message: 'Falta adb o trace_processor_shell para medir rendimiento.' }, result };
    }

    const base = this.adbBase(adb, serial);
    const cierre = await this.measureColdStart(adb, packageName, serial);
    const batteryBefore = await this.batteryLevel(adb, serial);

    const remoteTrace = `/data/misc/perfetto-traces/mobile-audit-${Date.now()}.pftrace`;
    const localTrace = path.join(TRACES_DIR, `${crypto.randomUUID()}.pftrace`);
    const CEILING_MS = 120000;
    const { closed } = this.startTraceRecording(adb, packageName, remoteTrace, CEILING_MS, serial);

    let result: T;
    try {
      result = await work();
    } finally {
      await execAsync(`${base} shell pkill -2 perfetto`).catch(() => {});
      await closed.catch(() => {});
    }

    const batteryAfter = await this.batteryLevel(adb, serial);
    const pssAfter = await this.pssMb(adb, packageName, serial);

    let trace: any = { available: false, note: 'No se pudo bajar la traza de Perfetto.' };
    try {
      await execAsync(`${base} pull "${remoteTrace}" "${localTrace}"`, { maxBuffer: 1024 * 1024 * 50 });
      await execAsync(`${base} shell rm -f "${remoteTrace}"`).catch(() => {});
      if (fs.existsSync(localTrace)) {
        trace = await this.queryTrace(tpPath, localTrace, packageName);
        fs.unlink(localTrace, () => {});
      }
    } catch (err: any) {
      trace = { available: false, note: `Fallo bajando/leyendo la traza: ${err.message}` };
    }

    const perf = {
      available: true,
      arranque: cierre,
      bateria:
        batteryBefore !== null && batteryAfter !== null
          ? { antes: batteryBefore, despues: batteryAfter, cayoPuntos: batteryBefore - batteryAfter }
          : { available: false, note: 'No se pudo leer el nivel de batería.' },
      memoria: { ...trace.memory, pssFinalMb: pssAfter },
      cpu: trace.cpu,
      rendering: trace.rendering,
    };
    return { perf, result };
  }

  private startTraceRecording(adb: string, packageName: string, remotePath: string, ceilingMs: number, serial?: string): { closed: Promise<void> } {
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
duration_ms: ${ceilingMs}
`;
    const spawnArgs = serial ? ['-s', serial, 'shell', 'perfetto', '-c', '-', '--txt', '-o', remotePath] : ['shell', 'perfetto', '-c', '-', '--txt', '-o', remotePath];
    const proc = spawn(adb, spawnArgs);
    proc.stdin.write(config);
    proc.stdin.end();
    const closed = new Promise<void>((resolve, reject) => {
      proc.on('close', () => resolve());
      proc.on('error', reject);
    });
    return { closed };
  }

  private async queryTrace(tpPath: string, tracePath: string, packageName: string) {
    const [cpu, memory, frames] = await Promise.all([
      this.queryCpu(tpPath, tracePath, packageName),
      this.queryMemory(tpPath, tracePath, packageName),
      this.queryFrames(tpPath, tracePath, packageName),
    ]);
    return { cpu, memory, rendering: frames };
  }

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
