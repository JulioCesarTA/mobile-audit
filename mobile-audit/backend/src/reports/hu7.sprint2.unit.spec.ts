// HU7 - Generar reportes desde la aplicación móvil (Sprint 2)
import { BadRequestException } from '@nestjs/common';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';

const fetchOriginal = global.fetch;

function ollamaResponde(...respuestas: any[]) {
  global.fetch = jest.fn(async () => {
    const r = respuestas.length > 1 ? respuestas.shift() : respuestas[0];
    return { json: async () => ({ response: JSON.stringify(r) }) };
  }) as any;
}

function ollamaApagado() {
  global.fetch = jest.fn(async () => {
    throw new Error('ECONNREFUSED 127.0.0.1:11434');
  }) as any;
}

function prismaFalso() {
  const corridas = [
    { passed: true, cpuMs: 900, createdAt: new Date('2026-10-05') },
    { passed: false, cpuMs: 1500, createdAt: new Date('2026-10-06') },
  ];
  const portabilidad = [
    { createdAt: new Date('2026-10-07'), devices: [
      { tier: 'alta', result: 'PASSED' }, { tier: 'media', result: 'PASSED' }, { tier: 'baja', result: 'FAILED' },
    ] },
  ];
  const flujos = [{ appPackage: 'bo.condominio.tienda' }, { appPackage: 'bo.condominio.tienda' }, { appPackage: 'com.mobileaudit.sample' }];
  return {
    testRun: {
      count: jest.fn(async ({ where }) => corridas.filter((c) => where.passed === undefined || c.passed === where.passed).length),
      aggregate: jest.fn(async () => ({ _avg: { cpuMs: 1200, memoryPeakMb: 184.56, startupMs: 742.4, jankPercent: 4.46 } })),
      findMany: jest.fn(async () => corridas),
    },
    portabilityRun: { count: jest.fn(async () => portabilidad.length), findMany: jest.fn(async () => portabilidad) },
    yamlFlow: { count: jest.fn(async () => flujos.length), findMany: jest.fn(async () => flujos) },
  } as any;
}

afterAll(() => {
  global.fetch = fetchOriginal;
});

describe('HU7 - Generar reportes', () => {
  describe('Interpretación del pedido', () => {
    it('PU-HU7-01 sin Ollama el pedido se toma como resumen general ("todo") sin fechas', async () => {
      ollamaApagado();
      const r = await (new ReportsService(prismaFalso()) as any).classify('mostrame cómo me fue');
      expect(r).toEqual({ tipo: 'todo', desde: null, hasta: null });
    });

    it('PU-HU7-02 un año escrito por el usuario manda sobre lo que copió el modelo', async () => {
      ollamaResponde({ tipo: 'rendimiento', desde: '2024-01-01', hasta: null });
      const r = await (new ReportsService(prismaFalso()) as any).classify('rendimiento del 2026');
      expect(r).toEqual({ tipo: 'rendimiento', desde: '2026-01-01', hasta: '2026-12-31' });
    });

    it('PU-HU7-03 un mes y un año dan el rango de ese mes completo', async () => {
      ollamaApagado();
      const r = await (new ReportsService(prismaFalso()) as any).classify('portabilidad de febrero del 2028');
      expect([r.desde, r.hasta]).toEqual(['2028-02-01', '2028-02-29']);
    });

    it('PU-HU7-04 si el modelo devuelve un tipo que no existe se usa "todo"', async () => {
      ollamaResponde({ tipo: 'ventas', desde: null, hasta: null });
      expect((await (new ReportsService(prismaFalso()) as any).classify('ventas')).tipo).toBe('todo');
    });
  });

  describe('generateReport', () => {
    it('PU-HU7-05 reporte de rendimiento: totales, aprobadas y promedios redondeados', async () => {
      ollamaResponde({ tipo: 'rendimiento', desde: null, hasta: null }, { resumen: 'Se corrieron 2 pruebas.' });
      const prisma = prismaFalso();
      const r: any = await new ReportsService(prisma).generateReport('u-1', 'rendimiento');
      expect(r.tipo).toBe('rendimiento');
      expect(r.total).toBe(2);
      expect(r.resumen).toBe('Se corrieron 2 pruebas.');
      expect(prisma.testRun.count).toHaveBeenCalledWith({ where: { userId: 'u-1', passed: true } });
    });

    it('PU-HU7-06 reporte de portabilidad: cuenta los dispositivos compatibles por gama', async () => {
      ollamaApagado();
      const s: any = new ReportsService(prismaFalso());
      const r = await s.fetchPortabilidad('u-1', null, null);
      expect(r.datos).toEqual({ total: 1, porGama: { alta: 1, media: 1, baja: 1 }, compatiblesPorGama: { alta: 1, media: 1, baja: 0 } });
    });

    it('PU-HU7-07 reporte de flujos: lista los paquetes sin repetir', async () => {
      const r = await (new ReportsService(prismaFalso()) as any).fetchFlujos('u-1', null, null);
      expect(r.datos).toEqual({ total: 3, paquetes: ['bo.condominio.tienda', 'com.mobileaudit.sample'] });
    });

    it('PU-HU7-08 el resumen general junta rendimiento, portabilidad y flujos', async () => {
      ollamaApagado();
      const r: any = await new ReportsService(prismaFalso()).generateReport('u-1', 'resumen general');
      expect(r.tipo).toBe('todo');
      expect(r.total).toBe(2 + 1 + 3);
      expect(r.filas).toHaveLength(6);
    });

    it('PU-HU7-09 solo consulta los datos del usuario que inició sesión y en el rango pedido', async () => {
      ollamaApagado();
      const prisma = prismaFalso();
      await new ReportsService(prisma).generateReport('u-7', 'flujos', '2026-10-01', '2026-10-31');
      const where = prisma.yamlFlow.count.mock.calls[0][0].where;
      expect(where.userId).toBe('u-7');
      expect(where.createdAt.gte.toISOString().slice(0, 10)).toBe('2026-10-01');
      expect(where.createdAt.lte.getDate()).toBe(31);
    });

    it('PU-HU7-10 sin resultados responde que no encontró nada, sin llamar al modelo', async () => {
      ollamaApagado();
      const s: any = new ReportsService(prismaFalso());
      expect(await s.narrar('rendimiento', { total: 0 })).toBe('No encontré nada para ese pedido en el rango de fechas indicado.');
    });

    it('PU-HU7-11 sin Ollama el resumen igual informa la cantidad encontrada', async () => {
      ollamaApagado();
      const s: any = new ReportsService(prismaFalso());
      expect(await s.narrar('flujos', { total: 3 })).toBe('Encontré 3 resultado(s), pero no pude redactar el resumen (Ollama no disponible).');
    });
  });

  describe('Comandos sobre la tabla', () => {
    const cols = ['passed', 'cpuMs', 'jankPercent', 'createdAt'];

    it('PU-HU7-12 "ordená por jank de mayor a menor" ordena la columna en forma descendente', async () => {
      ollamaResponde({ accion: 'ordenar', columna: 'jankPercent', direccion: 'desc' });
      expect(await new ReportsService(prismaFalso()).classifyTableCommand('quiero ver primero los que tienen más jank', cols)).toEqual({
        accion: 'ordenar', columna: 'jankPercent', direccion: 'desc',
      });
    });

    it('PU-HU7-13 pedir otro tipo de reporte o un año no llama al modelo: es un reporte nuevo', async () => {
      ollamaApagado();
      const s = new ReportsService(prismaFalso());
      for (const t of ['dame mis flujos guardados', 'lo del 2025', 'portabilidad en gama baja']) {
        expect((await s.classifyTableCommand(t, cols)).accion).toBe('nuevo_reporte');
      }
      expect(global.fetch).not.toHaveBeenCalled();
    });

    it('PU-HU7-14 si el modelo nombra una columna que no está en pantalla se toma como reporte nuevo', async () => {
      ollamaResponde({ accion: 'ocultar_columna', columna: 'batteryBefore', direccion: null });
      expect((await new ReportsService(prismaFalso()).classifyTableCommand('sacá la batería', cols)).accion).toBe('nuevo_reporte');
    });

    it('PU-HU7-15 sin Ollama los comandos de tabla devuelven reporte nuevo', async () => {
      ollamaApagado();
      expect(await new ReportsService(prismaFalso()).classifyTableCommand('ocultá el resultado', cols)).toEqual({
        accion: 'nuevo_reporte', columna: null, direccion: null,
      });
    });
  });

  describe('ReportsController', () => {
    const service = { generateReport: jest.fn(async () => ({ ok: true })), classifyTableCommand: jest.fn(async () => ({ ok: 2 })) } as any;
    const c = new ReportsController(service);

    it('PU-HU7-16 sin texto del pedido responde 400', () => {
      expect(() => c.query({ user: { id: 'u-1' } }, { text: '   ' })).toThrow(BadRequestException);
    });

    it('PU-HU7-17 un comando sin instrucción o sin columnas responde 400', () => {
      expect(() => c.command({ instruccion: '', columnas: ['passed'] })).toThrow('Falta la instrucción.');
      expect(() => c.command({ instruccion: 'ordená', columnas: [] })).toThrow('Faltan las columnas actuales.');
    });

    it('PU-HU7-18 con datos completos pasa el id del usuario del token al servicio', async () => {
      await c.query({ user: { id: 'u-9' } }, { text: 'rendimiento', desde: '2026-10-01' });
      expect(service.generateReport).toHaveBeenCalledWith('u-9', 'rendimiento', '2026-10-01', undefined);
    });
  });
});
