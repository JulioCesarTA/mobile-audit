// HU5 - Medir el rendimiento de la app con Perfetto (Sprint 2)
jest.mock('child_process', () => require('../../test/adb-falso').childProcessFalso);
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { comandos, reiniciar, responder } from '../../test/adb-falso';
import { PerformanceService } from './performance.service';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'hu5-'));
const PKG = 'bo.condominio.tienda';

function conTraceProcessor() {
  fs.mkdirSync(path.join(TMP, 'tools', 'perfetto'), { recursive: true });
  fs.writeFileSync(path.join(TMP, 'tools', 'perfetto', 'trace_processor_shell'), '');
}

function telefono(sql: { cpu?: string; mem?: string; frames?: string } = {}) {
  responder(/version$/, 'Android Debug Bridge version 1.0.41');
  responder(/resolve-activity/, 'priority=0 preferredOrder=0\nbo.condominio.tienda/.MainActivity\n');
  responder(/am force-stop|pkill -2 perfetto|shell rm -f/, '');
  responder(/am start -W/, 'Status: ok\nLaunchState: COLD\nTotalTime: 742\nWaitTime: 760\n');
  let lecturas = 0;
  responder(/dumpsys battery/, () => `level: ${++lecturas === 1 ? 88 : 86}\n`);
  responder(/dumpsys meminfo/, '                 TOTAL PSS:   131072            TOTAL RSS:   190000\n');
  responder(/ pull /, (cmd) => {
    const local = cmd.match(/"([^"]+\.pftrace)"\s*$/)![1];
    fs.writeFileSync(local, 'traza');
    return '1 file pulled';
  });
  responder(/sched_slice/, sql.cpu ?? 'total_cpu_ns,slice_count\n"1534000000","412"\n');
  responder(/mem\.rss/, sql.mem ?? 'max_rss_bytes\n"209715200"\n');
  responder(/frame_timeline/, sql.frames ?? 'total_frames,janky_frames\n"600","27"\n');
}

beforeEach(() => {
  reiniciar();
  jest.spyOn(process, 'cwd').mockReturnValue(TMP);
});
afterEach(() => jest.restoreAllMocks());
afterAll(() => fs.rmSync(TMP, { recursive: true, force: true }));

describe('HU5 - Medir el rendimiento de la app', () => {
  it('PU-HU5-01 sin adb ni trace_processor la prueba igual se ejecuta y avisa que no hubo medición', async () => {
    responder(/version$/, new Error('sin adb'));
    const work = jest.fn(async () => 'flujo ok');
    const r = await new PerformanceService().measureDuringFlow(PKG, work);
    expect(work).toHaveBeenCalledTimes(1);
    expect(r.result).toBe('flujo ok');
    expect(r.perf).toEqual({ available: false, message: 'Falta adb o trace_processor_shell para medir rendimiento.' });
  });

  it('PU-HU5-02 mide el arranque en frío con am start -W (TotalTime en ms)', async () => {
    conTraceProcessor();
    telefono();
    const r = await new PerformanceService().measureDuringFlow(PKG, async () => null);
    expect(r.perf.arranque).toEqual({ available: true, totalTimeMs: 742 });
    expect(comandos.some((c) => c.includes('am force-stop bo.condominio.tienda'))).toBe(true);
  });

  it('PU-HU5-03 calcula la batería consumida (antes, después y puntos que bajó)', async () => {
    conTraceProcessor();
    telefono();
    const r = await new PerformanceService().measureDuringFlow(PKG, async () => null);
    expect(r.perf.bateria).toEqual({ antes: 88, despues: 86, cayoPuntos: 2 });
  });

  it('PU-HU5-04 convierte el tiempo de CPU de la traza de nanosegundos a milisegundos', async () => {
    conTraceProcessor();
    telefono();
    const r = await new PerformanceService().measureDuringFlow(PKG, async () => null);
    expect(r.perf.cpu).toEqual({ available: true, totalCpuMs: 1534 });
  });

  it('PU-HU5-05 informa el pico de memoria RSS y la memoria PSS final en MB', async () => {
    conTraceProcessor();
    telefono();
    const r = await new PerformanceService().measureDuringFlow(PKG, async () => null);
    expect(r.perf.memoria).toEqual({ available: true, maxRssMb: 200, pssFinalMb: 128 });
  });

  it('PU-HU5-06 calcula el porcentaje de cuadros con jank', async () => {
    conTraceProcessor();
    telefono();
    const r = await new PerformanceService().measureDuringFlow(PKG, async () => null);
    expect(r.perf.rendering).toEqual({ available: true, totalFrames: 600, jankyFrames: 27, jankyPercent: 4.5 });
  });

  it('PU-HU5-07 sin datos en la traza explica qué métrica faltó en lugar de inventar un valor', async () => {
    conTraceProcessor();
    telefono({ cpu: 'total_cpu_ns,slice_count\n[NULL],0\n', mem: 'max_rss_bytes\n[NULL]\n', frames: 'total_frames,janky_frames\n"0","0"\n' });
    const r = await new PerformanceService().measureDuringFlow(PKG, async () => null);
    expect(r.perf.cpu.available).toBe(false);
    expect(r.perf.memoria.available).toBe(false);
    expect(r.perf.rendering.note).toContain('Sin datos de frame timeline');
  });

  it('PU-HU5-08 si la traza no se puede bajar del teléfono lo informa y conserva las otras métricas', async () => {
    conTraceProcessor();
    telefono();
    responder(/ pull /, new Error('remote object does not exist'));
    const r = await new PerformanceService().measureDuringFlow(PKG, async () => null);
    expect(r.perf.cpu).toBeUndefined();
    expect(r.perf.arranque.totalTimeMs).toBe(742);
    expect(r.perf.bateria.cayoPuntos).toBe(2);
  });

  it('PU-HU5-09 detiene la grabación de Perfetto aunque el flujo falle', async () => {
    conTraceProcessor();
    telefono();
    await expect(
      new PerformanceService().measureDuringFlow(PKG, async () => {
        throw new Error('Maestro falló');
      }),
    ).rejects.toThrow('Maestro falló');
    expect(comandos.some((c) => c.includes('pkill -2 perfetto'))).toBe(true);
  });

  it('PU-HU5-10 si no encuentra la actividad principal no inventa el tiempo de arranque', async () => {
    conTraceProcessor();
    telefono();
    responder(/resolve-activity/, 'No activity found\n');
    const r = await new PerformanceService().measureDuringFlow(PKG, async () => null);
    expect(r.perf.arranque).toEqual({ available: false, note: 'No se pudo resolver la activity principal.' });
  });

  it('PU-HU5-11 si no puede leer la batería lo informa como no disponible', async () => {
    conTraceProcessor();
    telefono();
    responder(/dumpsys battery/, new Error('sin servicio'));
    const r = await new PerformanceService().measureDuringFlow(PKG, async () => null);
    expect(r.perf.bateria).toEqual({ available: false, note: 'No se pudo leer el nivel de batería.' });
  });

  it('PU-HU5-12 lee el CSV de trace_processor quitando comillas y los [NULL]', () => {
    const filas = (new PerformanceService() as any).parseCsv('a,b,c\n"1","x",[NULL]\n"2","y","z"\n');
    expect(filas).toEqual([
      { a: '1', b: 'x', c: null },
      { a: '2', b: 'y', c: 'z' },
    ]);
  });

  it('PU-HU5-13 graba con Perfetto en el dispositivo elegido por número de serie', async () => {
    conTraceProcessor();
    telefono();
    await new PerformanceService().measureDuringFlow(PKG, async () => null, 'R58N12');
    expect(comandos.some((c) => c.includes('-s R58N12 shell perfetto -c - --txt -o'))).toBe(true);
  });

  const DETALLE = [
    '"segundos","cpu_ms","descartados"\n3.000000,600.000000,0',
    '"seg","ms"\n0,500.000000\n2,100.000000',
    '"hilo","ms"\n"main",450.000000\n"RenderThread",150.000000',
    '"seg","mb"\n0,100.000000\n1,150.000000\n2,140.000000',
    '"n","p50","p90","p99","peor","congelados","por_la_app"\n100,6.100000,11.000000,37.800000,107.700000,0,7',
    '"causa","n"\n"app",7\n"cola",3',
    '"tarea","veces","peor","total"\n"dibujar, medir",12,112.600000,494.800000',
  ];

  it('PU-HU5-14 detalla CPU, memoria, cuadros y tareas con los datos de la traza', async () => {
    conTraceProcessor();
    telefono();
    responder(/descartados/, DETALLE.join('\n\n') + '\n');
    const { detalle } = (await new PerformanceService().measureDuringFlow(PKG, async () => null)).perf;
    expect(detalle).toMatchObject({ available: true, segundos: 3, trazaCompleta: true });
    expect(detalle.cpu).toMatchObject({ promedioPct: 20, picoPct: 50 });
    expect(detalle.cpu.porSegundo).toEqual([{ seg: 0, valor: 50 }, { seg: 1, valor: 0 }, { seg: 2, valor: 10 }]);
    expect(detalle.cpu.hilos[0]).toEqual({ nombre: 'main', ms: 450, pct: 75 });
    expect(detalle.memoria).toMatchObject({ inicialMb: 100, finalMb: 140, promedioMb: 130 });
    expect(detalle.cuadros).toMatchObject({ total: 100, medianaMs: 6.1, peorMs: 107.7, congelados: 0, porLaApp: 7 });
    expect(detalle.cuadros.causas).toEqual([{ causa: 'La app tardó en prepararlo', n: 7 }, { causa: 'Cuadros acumulados en la cola', n: 3 }]);
    expect(detalle.tareas).toEqual([{ nombre: 'dibujar, medir', veces: 12, peorMs: 112.6, totalMs: 494.8 }]);
  });

  it('PU-HU5-15 avisa si la grabación se llenó y no inventa las tablas que faltan', async () => {
    conTraceProcessor();
    telefono();
    responder(/descartados/, '"segundos","cpu_ms","descartados"\n2.000000,100.000000,1833\n');
    const { detalle } = (await new PerformanceService().measureDuringFlow(PKG, async () => null)).perf;
    expect(detalle.trazaCompleta).toBe(false);
    expect(detalle).toMatchObject({ memoria: null, cuadros: null, tareas: [] });
  });

  it('PU-HU5-16 si el detalle falla lo informa y conserva las métricas principales', async () => {
    conTraceProcessor();
    telefono();
    responder(/descartados/, new Error('traza dañada'));
    const { perf } = await new PerformanceService().measureDuringFlow(PKG, async () => null);
    expect(perf.detalle).toMatchObject({ available: false, note: 'No se pudo leer el detalle de la traza: traza dañada' });
    expect(perf.cpu.totalCpuMs).toBe(1534);
  });

  it('PU-HU5-17 informa el reparto de la memoria y la temperatura de la batería', async () => {
    conTraceProcessor();
    telefono();
    responder(/dumpsys battery/, 'level: 82\n  temperature: 396\n');
    responder(/dumpsys meminfo/, ' App Summary\n           Java Heap:    14336      28232\n            Graphics:     6144       6304\n           TOTAL PSS:    66212   TOTAL RSS: 196864\n');
    const { perf } = await new PerformanceService().measureDuringFlow(PKG, async () => null);
    expect(perf.memoria.pssFinalMb).toBe(64.7);
    expect(perf.detalle.repartoMemoria).toEqual([{ nombre: 'Objetos Java/Kotlin', mb: 14 }, { nombre: 'Gráficos', mb: 6 }]);
    expect(perf.detalle.temperatura).toEqual({ antes: 39.6, despues: 39.6 });
  });
});
