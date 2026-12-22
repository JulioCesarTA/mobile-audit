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

// Se traducen acá y no en el SQL: en Windows los acentos se rompen al pasar por la línea de comandos.
const CAUSAS_JANK: Record<string, string> = {
  app: 'La app tardó en prepararlo',
  composicion: 'Android tardó en componer la pantalla',
  pantalla: 'Demora del hardware de la pantalla',
  cola: 'Cuadros acumulados en la cola',
  desconocida: 'Android no identificó la causa',
};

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

  private async battery(adb: string, serial?: string): Promise<{ nivel: number | null; temp: number | null }> {
    try {
      const { stdout } = await execAsync(`${this.adbBase(adb, serial)} shell dumpsys battery`);
      const nivel = stdout.match(/level:\s*(\d+)/);
      const temp = stdout.match(/temperature:\s*(\d+)/);
      return { nivel: nivel ? Number(nivel[1]) : null, temp: temp ? Number(temp[1]) / 10 : null };
    } catch {
      return { nivel: null, temp: null };
    }
  }

  /** PSS final y en qué se reparte (sección «App Summary» de dumpsys meminfo). */
  private async pssMb(adb: string, packageName: string, serial?: string): Promise<{ total: number | null; reparto: { nombre: string; mb: number }[] }> {
    try {
      const { stdout } = await execAsync(`${this.adbBase(adb, serial)} shell dumpsys meminfo ${packageName}`);
      const aMb = (kb: string) => Number((Number(kb) / 1024).toFixed(1));
      const m = stdout.match(/TOTAL PSS:\s*(\d+)/);
      const resumen = stdout.slice(Math.max(stdout.indexOf('App Summary'), 0));
      const reparto = [
        ['Java Heap', 'Objetos Java/Kotlin'],
        ['Native Heap', 'Memoria nativa'],
        ['Code', 'Código'],
        ['Stack', 'Pilas de los hilos'],
        ['Graphics', 'Gráficos'],
        ['Private Other', 'Otra memoria propia'],
        ['System', 'Sistema'],
      ].flatMap(([clave, nombre]) => {
        const fila = resumen.match(new RegExp(`^\\s*${clave}:\\s*(\\d+)`, 'm'));
        return fila ? [{ nombre, mb: aMb(fila[1]) }] : [];
      });
      return { total: m ? aMb(m[1]) : null, reparto };
    } catch {
      return { total: null, reparto: [] };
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
    // Con el teléfono por el túnel cada comando tarda ~1 s: los que no dependen entre sí van juntos.
    const [cierre, { nivel: batteryBefore, temp: tempBefore }] = await Promise.all([
      this.measureColdStart(adb, packageName, serial),
      this.battery(adb, serial),
    ]);

    const remoteTrace = `/data/misc/perfetto-traces/mobile-audit-${Date.now()}.pftrace`;
    const localTrace = path.join(TRACES_DIR, `${crypto.randomUUID()}.pftrace`);
    const CEILING_MS = 300000;
    const { closed } = this.startTraceRecording(adb, packageName, remoteTrace, CEILING_MS, serial);

    let result: T;
    try {
      result = await work();
    } finally {
      await execAsync(`${base} shell pkill -2 perfetto`).catch(() => {});
      await closed.catch(() => {});
    }

    const [{ nivel: batteryAfter, temp: tempAfter }, pssAfter] = await Promise.all([
      this.battery(adb, serial),
      this.pssMb(adb, packageName, serial),
    ]);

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
      memoria: { ...trace.memory, pssFinalMb: pssAfter.total },
      cpu: trace.cpu,
      rendering: trace.rendering,
      detalle: {
        ...(trace.detalle ?? { available: false, note: trace.note }),
        repartoMemoria: pssAfter.reparto,
        temperatura: tempBefore !== null && tempAfter !== null ? { antes: tempBefore, despues: tempAfter } : null,
      },
    };
    return { perf, result };
  }

  private startTraceRecording(adb: string, packageName: string, remotePath: string, ceilingMs: number, serial?: string): { closed: Promise<void> } {
    // Cuadros y memoria van en su propio buffer: los eventos del planificador son muchísimos y, si
    // llenan el suyo, no se llevan puestas las otras métricas. La traza se comprime porque hay que bajarla.
    const config = `
compression_type: COMPRESSION_TYPE_DEFLATE
buffers: { size_kb: 131072 fill_policy: DISCARD }
buffers: { size_kb: 16384 fill_policy: DISCARD }
data_sources: {
  config {
    name: "linux.process_stats"
    target_buffer: 1
    process_stats_config { scan_all_processes_on_start: true proc_stats_poll_ms: 1000 }
  }
}
data_sources: { config { name: "android.surfaceflinger.frametimeline" target_buffer: 1 } }
data_sources: {
  config {
    name: "linux.ftrace"
    target_buffer: 0
    ftrace_config {
      ftrace_events: "sched/sched_switch"
      ftrace_events: "sched/sched_process_exit"
      compact_sched { enabled: true }
      atrace_categories: "view"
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
    // Va después y en una sola llamada: cada consulta vuelve a cargar la traza entera en memoria.
    const detalle = await this.queryDetalle(tpPath, tracePath, packageName);
    return { cpu, memory, rendering: frames, detalle };
  }

  /**
   * Detalle del rendimiento: CPU y memoria segundo a segundo, hilos que más trabajaron, duración y
   * causa de los cuadros lentos y tareas más largas del hilo principal. Se mide desde que el flujo
   * abre la app (o desde su primera actividad, si ya estaba abierta) hasta su última actividad.
   */
  private async queryDetalle(tpPath: string, tracePath: string, packageName: string) {
    const upids = this.appUpids(packageName);
    const cpuApp = `FROM sched_slice s JOIN thread t USING(utid) WHERE t.upid IN (${upids}) AND s.dur > 0`;
    const inicio = `(SELECT COALESCE((SELECT MIN(start_ts) FROM process WHERE upid IN (${upids})), (SELECT MIN(s.ts) ${cpuApp})))`;
    const cuadros = `FROM actual_frame_timeline_slice WHERE upid IN (${upids}) AND dur > 0`;
    const sql = [
      `SELECT ((SELECT MAX(s.ts + s.dur) ${cpuApp}) - ${inicio}) / 1e9 AS segundos,
              (SELECT SUM(s.dur) / 1e6 ${cpuApp} AND s.ts >= ${inicio}) AS cpu_ms,
              (SELECT COALESCE(SUM(value), 0) FROM stats WHERE name = 'traced_buf_chunks_discarded') AS descartados`,
      `SELECT CAST((s.ts - ${inicio}) / 1000000000 AS INT) AS seg, SUM(s.dur) / 1e6 AS ms ${cpuApp} AND s.ts >= ${inicio} GROUP BY seg ORDER BY seg`,
      `SELECT CASE WHEN t.is_main_thread = 1 THEN 'main' ELSE t.name END AS hilo, SUM(s.dur) / 1e6 AS ms ${cpuApp} AND s.ts >= ${inicio} GROUP BY hilo ORDER BY ms DESC LIMIT 6`,
      `SELECT CAST((c.ts - ${inicio}) / 1000000000 AS INT) AS seg, MAX(c.value) / 1048576.0 AS mb
       FROM counter c JOIN process_counter_track p ON c.track_id = p.id
       WHERE p.upid IN (${upids}) AND p.name = 'mem.rss' AND c.ts >= ${inicio} GROUP BY seg ORDER BY seg`,
      `SELECT COUNT(*) AS n, PERCENTILE(dur, 50) / 1e6 AS p50, PERCENTILE(dur, 90) / 1e6 AS p90, PERCENTILE(dur, 99) / 1e6 AS p99, MAX(dur) / 1e6 AS peor,
              SUM(dur > 700000000) AS congelados, SUM(jank_type LIKE '%App Deadline Missed%') AS por_la_app ${cuadros}`,
      // Un cuadro puede traer varias causas: se cuenta una sola vez, por la más cercana a la app.
      `SELECT CASE WHEN jank_type LIKE '%App Deadline Missed%' THEN 'app'
                   WHEN jank_type LIKE '%SurfaceFlinger%' THEN 'composicion'
                   WHEN jank_type LIKE '%Display HAL%' THEN 'pantalla'
                   WHEN jank_type LIKE '%Buffer Stuffing%' THEN 'cola'
                   ELSE 'desconocida' END AS causa, COUNT(*) AS n ${cuadros} AND jank_type != 'None' GROUP BY causa ORDER BY n DESC`,
      `SELECT CASE WHEN sl.name GLOB 'Choreographer#doFrame*' THEN 'Choreographer#doFrame'
                   WHEN sl.name GLOB 'deliverInputEvent*' THEN 'deliverInputEvent'
                   WHEN sl.name GLOB 'ViewPostImeInputStage*' THEN 'ViewPostImeInputStage'
                   ELSE REPLACE(sl.name, '"', '') END AS tarea,
              COUNT(*) AS veces, MAX(sl.dur) / 1e6 AS peor, SUM(sl.dur) / 1e6 AS total
       FROM slice sl JOIN thread_track tt ON sl.track_id = tt.id JOIN thread t USING(utid)
       WHERE t.upid IN (${upids}) AND t.is_main_thread = 1 AND sl.depth = 0 AND sl.dur > 0 AND sl.ts >= ${inicio}
       GROUP BY tarea ORDER BY peor DESC LIMIT 5`,
    ].join(';\n');
    try {
      const { stdout } = await execFileAsync(tpPath, ['query', '--format', 'csv', tracePath, sql], { maxBuffer: 1024 * 1024 * 20 });
      // Cada consulta devuelve su propia tabla, separada de la siguiente por una línea en blanco.
      const tablas = stdout.replace(/\r/g, '').trim().split(/\n\s*\n/).map((t) => this.parseCsv(t));
      const tabla = (columna: string, otra: string) => tablas.find((t) => t[0] && columna in t[0] && otra in t[0]) ?? [];
      const n1 = (v: any) => Number(Number(v).toFixed(1));

      const base = tabla('segundos', 'cpu_ms')[0];
      const segundos = Number(base?.segundos);
      if (!segundos) return { available: false, note: 'La traza no tiene actividad de la app para detallar.' };
      const cpuMs = Number(base.cpu_ms);

      // Un segundo sin filas es un segundo sin uso de CPU: se completa con 0 para no deformar la curva.
      const porSegundo = new Map(tabla('seg', 'ms').map((f) => [Number(f.seg), Number(f.ms)]));
      const cpuPorSegundo = Array.from({ length: Math.ceil(segundos) }, (_, seg) => ({ seg, valor: n1((porSegundo.get(seg) ?? 0) / 10) }));
      const memPorSegundo = tabla('seg', 'mb').map((f) => ({ seg: Number(f.seg), valor: n1(f.mb) }));
      const f = tabla('p50', 'p90')[0];

      return {
        available: true,
        segundos: n1(segundos),
        trazaCompleta: Number(base.descartados) === 0,
        cpu: {
          promedioPct: n1(cpuMs / segundos / 10),
          picoPct: Math.max(...cpuPorSegundo.map((p) => p.valor)),
          porSegundo: cpuPorSegundo,
          hilos: tabla('hilo', 'ms').map((h) => ({ nombre: h.hilo, ms: Math.round(Number(h.ms)), pct: n1((Number(h.ms) / cpuMs) * 100) })),
        },
        memoria: memPorSegundo.length
          ? {
              inicialMb: memPorSegundo[0].valor,
              finalMb: memPorSegundo[memPorSegundo.length - 1].valor,
              promedioMb: n1(memPorSegundo.reduce((a, p) => a + p.valor, 0) / memPorSegundo.length),
              porSegundo: memPorSegundo,
            }
          : null,
        cuadros: Number(f?.n)
          ? {
              total: Number(f.n),
              medianaMs: n1(f.p50),
              p90Ms: n1(f.p90),
              p99Ms: n1(f.p99),
              peorMs: n1(f.peor),
              congelados: Number(f.congelados),
              porLaApp: Number(f.por_la_app),
              causas: tabla('causa', 'n').map((c) => ({ causa: CAUSAS_JANK[c.causa] ?? c.causa, n: Number(c.n) })),
            }
          : null,
        tareas: tabla('tarea', 'veces').map((t) => ({ nombre: t.tarea, veces: Number(t.veces), peorMs: n1(t.peor), totalMs: n1(t.total) })),
      };
    } catch (err: any) {
      return { available: false, note: `No se pudo leer el detalle de la traza: ${String(err.stderr || err.message).trim().split('\n').pop()}` };
    }
  }

  private async runSql(tpPath: string, tracePath: string, sql: string): Promise<any[]> {
    const { stdout } = await execFileAsync(tpPath, ['query', '--format', 'csv', tracePath, sql], {
      maxBuffer: 1024 * 1024 * 20,
    });
    return this.parseCsv(stdout);
  }

  private parseCsv(csv: string): any[] {
    const lines = csv.trim().split('\n').filter(Boolean);
    if (lines.length < 1) return [];
    const parseLine = (line: string) =>
      (line.match(/("[^"]*"|[^,]*)(,|$)/g) ?? [])
        .slice(0, line.endsWith(',') ? undefined : -1)
        .map((cell) => cell.replace(/,$/, '').trim().replace(/^"|"$/g, ''));
    const headers = parseLine(lines[0]);
    return lines.slice(1).map((line) => {
      const values = parseLine(line);
      const row: Record<string, any> = {};
      headers.forEach((h, i) => (row[h] = values[i] === '[NULL]' ? null : values[i]));
      return row;
    });
  }

  /**
   * Procesos de la app en la traza. Si la app arranca mientras graba Perfetto, el proceso nuevo
   * sale del zygote como "<pre-initialized>" y nunca toma el nombre del paquete; lo reconocemos por
   * su hilo principal, que sí se renombra (el kernel lo corta a los últimos 15 caracteres).
   */
  private appUpids(packageName: string): string {
    const pkg = packageName.replace(/'/g, "''");
    const hilo = pkg.slice(-15);
    return `SELECT upid FROM process WHERE name = '${pkg}' OR cmdline = '${pkg}'
            UNION SELECT p.upid FROM process p JOIN thread t ON t.upid = p.upid AND t.tid = p.pid
            WHERE t.name IN ('${pkg}', '${hilo}')`;
  }

  private async queryCpu(tpPath: string, tracePath: string, packageName: string) {
    try {
      const rows = await this.runSql(
        tpPath,
        tracePath,
        `SELECT SUM(sched_slice.dur) AS total_cpu_ns, COUNT(*) AS slice_count
         FROM sched_slice
         JOIN thread USING(utid)
         WHERE thread.upid IN (${this.appUpids(packageName)})`,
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
         WHERE process_counter_track.upid IN (${this.appUpids(packageName)}) AND process_counter_track.name = 'mem.rss'`,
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
         WHERE afl.upid IN (${this.appUpids(packageName)})`,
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
