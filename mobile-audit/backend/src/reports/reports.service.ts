import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

type Tipo = 'rendimiento' | 'portabilidad' | 'flujos' | 'todo';

const OLLAMA_URL = `${(process.env.OLLAMA_URL || 'http://localhost:11434').replace(/\/$/, '')}/api/generate`;
const MODEL = process.env.OLLAMA_REPORTS_MODEL || 'llama3.1:8b';

@Injectable()
export class ReportsService {
  constructor(private readonly prisma: PrismaService) {}

  // temperature 0 para que la clasificación sea determinística — con el sampling
  // default de Ollama la misma frase podía dar "ordenar" en una llamada y
  // "ocultar_columna" en la siguiente (probado repitiendo la misma frase 3 veces).
  private async ask(prompt: string): Promise<any> {
    const res = await fetch(OLLAMA_URL, {
      method: 'POST',
      body: JSON.stringify({
        model: MODEL,
        format: 'json',
        stream: false,
        prompt,
        options: { temperature: 0, seed: 42 },
      }),
    });
    const data: any = await res.json();
    return JSON.parse(data.response);
  }

  private async classify(text: string): Promise<{ tipo: Tipo; desde: string | null; hasta: string | null }> {
    const hoy = new Date().toISOString().slice(0, 10);
    const prompt = `Sos un clasificador de pedidos de reportes para una app de testing de apps mobile. Hoy es ${hoy}. El usuario pidió, por voz o texto: "${text}"

Clasificá el pedido en uno de estos tipos:
- "rendimiento": pruebas funcionales/de rendimiento (CPU, memoria, batería, arranque, frames)
- "portabilidad": corridas de portabilidad en 3 dispositivos reales de AWS (gama alta/media/baja)
- "flujos": los YAML de Maestro que el usuario guardó
- "todo": pidió un resumen general, no especificó un tipo

Si menciona una fecha o rango, convertilo a fechas ISO (YYYY-MM-DD):
- Si menciona SOLO un año (ej: "del 2024", "en 2025"), "desde" es 1 de enero de ese año Y "hasta" es 31 de diciembre de ESE MISMO año. Los dos, nunca solo uno.
- Si menciona un mes, "desde" es el día 1 de ese mes y "hasta" el último día de ese mes.
- Si no menciona ninguna fecha, "desde" y "hasta" van null.

Respondé SOLO JSON: {"tipo": "rendimiento|portabilidad|flujos|todo", "desde": "YYYY-MM-DD o null", "hasta": "YYYY-MM-DD o null"}`;
    let tipo: Tipo = 'todo';
    let desde: string | null = null;
    let hasta: string | null = null;
    try {
      const result = await this.ask(prompt);
      if (['rendimiento', 'portabilidad', 'flujos', 'todo'].includes(result.tipo)) tipo = result.tipo;
      desde = result.desde || null;
      hasta = result.hasta || null;
      if (desde && !hasta && /^\d{4}-01-01$/.test(desde)) {
        hasta = `${desde.slice(0, 4)}-12-31`;
      }
    } catch {
    }

    // A los modelos chicos/locales les cuesta copiar bien un año de 4 dígitos (probado: "del
    // 2026" lo devolvía como 2024, y una vez hasta inventó un rango de varios años) — si el
    // usuario dijo un año explícito en su propio texto, lo tomamos directo de ahí con una regex
    // en vez de confiar en lo que el modelo haya copiado. Si además dijo un mes (ej: "marzo del
    // 2024"), el rango es solo ese mes — probado que si no se chequea esto el override de año
    // pisaba el mes y devolvía el año completo en vez del mes pedido.
    const yearMatch = text.match(/\b(20\d{2})\b/);
    if (yearMatch) {
      const anio = yearMatch[1];
      const meses: Record<string, number> = {
        enero: 1, febrero: 2, marzo: 3, abril: 4, mayo: 5, junio: 6,
        julio: 7, agosto: 8, septiembre: 9, setiembre: 9, octubre: 10,
        noviembre: 11, diciembre: 12,
      };
      const mesMatch = text.toLowerCase().match(
        /\b(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)\b/,
      );
      if (mesMatch) {
        const mes = meses[mesMatch[1]];
        const ultimoDia = new Date(Number(anio), mes, 0).getDate();
        desde = `${anio}-${String(mes).padStart(2, '0')}-01`;
        hasta = `${anio}-${String(mes).padStart(2, '0')}-${String(ultimoDia).padStart(2, '0')}`;
      } else {
        desde = `${anio}-01-01`;
        hasta = `${anio}-12-31`;
      }
    }

    return { tipo, desde, hasta };
  }

  private dateRange(desde: string | null, hasta: string | null) {
    const range: { gte?: Date; lte?: Date } = {};
    if (desde) range.gte = new Date(desde + 'T00:00:00');
    if (hasta) range.lte = new Date(hasta + 'T23:59:59');
    return Object.keys(range).length ? range : undefined;
  }

  private round(n: number | null | undefined, digits = 0): number | null {
    if (n === null || n === undefined) return null;
    const f = 10 ** digits;
    return Math.round(n * f) / f;
  }

  private async fetchRendimiento(userId: string, desde: string | null, hasta: string | null) {
    const range = this.dateRange(desde, hasta);
    const where = { userId, ...(range ? { createdAt: range } : {}) };
    const [total, pasaron, agregados, filas] = await Promise.all([
      this.prisma.testRun.count({ where }),
      this.prisma.testRun.count({ where: { ...where, passed: true } }),
      this.prisma.testRun.aggregate({
        where,
        _avg: { cpuMs: true, memoryPeakMb: true, startupMs: true, jankPercent: true },
      }),
      this.prisma.testRun.findMany({ where, orderBy: { createdAt: 'desc' }, take: 20 }),
    ]);
    return {
      total,
      filas,
      datos: {
        total,
        pasaron,
        promedioCpuMs: this.round(agregados._avg.cpuMs),
        promedioMemoriaPicoMb: this.round(Number(agregados._avg.memoryPeakMb), 1),
        promedioArranqueMs: this.round(agregados._avg.startupMs),
        promedioJankPercent: this.round(Number(agregados._avg.jankPercent), 1),
      },
    };
  }

  private async fetchPortabilidad(userId: string, desde: string | null, hasta: string | null) {
    const range = this.dateRange(desde, hasta);
    const where = { userId, ...(range ? { createdAt: range } : {}) };
    const [total, filas] = await Promise.all([
      this.prisma.portabilityRun.count({ where }),
      this.prisma.portabilityRun.findMany({ where, orderBy: { createdAt: 'desc' }, take: 20, include: { devices: true } }),
    ]);
    const devices = filas.flatMap((f) => f.devices);
    const porGama = { alta: 0, media: 0, baja: 0 } as Record<string, number>;
    const compatiblesPorGama = { alta: 0, media: 0, baja: 0 } as Record<string, number>;
    for (const d of devices) {
      if (porGama[d.tier] !== undefined) {
        porGama[d.tier]++;
        if (d.result === 'PASSED') compatiblesPorGama[d.tier]++;
      }
    }
    return {
      total,
      filas,
      datos: { total, porGama, compatiblesPorGama },
    };
  }

  private async fetchFlujos(userId: string, desde: string | null, hasta: string | null) {
    const range = this.dateRange(desde, hasta);
    const where = { userId, ...(range ? { createdAt: range } : {}) };
    const [total, filas] = await Promise.all([
      this.prisma.yamlFlow.count({ where }),
      this.prisma.yamlFlow.findMany({ where, orderBy: { createdAt: 'desc' }, take: 20 }),
    ]);
    const paquetes = Array.from(new Set(filas.map((f) => f.appPackage)));
    return { total, filas, datos: { total, paquetes } };
  }

  private async narrar(tipo: Tipo, datos: any): Promise<string> {
    if (datos.total === 0) return 'No encontré nada para ese pedido en el rango de fechas indicado.';

    const prompts: Record<Tipo, string> = {
      rendimiento: `Estos números YA ESTÁN CALCULADOS correctamente sobre pruebas de rendimiento de una app mobile: ${JSON.stringify(datos)}
Redactá en español, en 2-3 líneas, un resumen usando EXACTAMENTE estos números — no los recalcules ni inventes otros. Respondé SOLO JSON: {"resumen": "..."}`,
      portabilidad: `Estos números YA ESTÁN CALCULADOS correctamente sobre corridas de portabilidad en 3 dispositivos reales (AWS, gamas alta/media/baja): ${JSON.stringify(datos)}
Redactá en español, en 2-3 líneas, un resumen usando EXACTAMENTE estos números. Respondé SOLO JSON: {"resumen": "..."}`,
      flujos: `Estos números YA ESTÁN CALCULADOS sobre flujos YAML de Maestro guardados por el usuario: ${JSON.stringify(datos)}
Redactá en español, en 2-3 líneas, un resumen usando EXACTAMENTE estos números. Respondé SOLO JSON: {"resumen": "..."}`,
      todo: `Estos números YA ESTÁN CALCULADOS sobre el uso general de una app de testing mobile: ${JSON.stringify(datos)}
Redactá en español, en 2-3 líneas, un resumen general usando EXACTAMENTE estos números. Respondé SOLO JSON: {"resumen": "..."}`,
    };

    try {
      const result = await this.ask(prompts[tipo]);
      return result.resumen || `Encontré ${datos.total} resultado(s).`;
    } catch {
      return `Encontré ${datos.total} resultado(s), pero no pude redactar el resumen (Ollama no disponible).`;
    }
  }

  private static readonly ETIQUETAS_COLUMNA: Record<string, string> = {
    passed: 'Resultado: si la prueba pasó o falló',
    summary: 'Resumen: texto descriptivo de lo que pasó en la prueba',
    startupMs: 'Arranque en milisegundos',
    cpuMs: 'CPU en milisegundos',
    memoryPeakMb: 'Memoria pico en MB',
    memoryFinalMb: 'Memoria final en MB',
    batteryBefore: 'Batería antes, en %',
    batteryAfter: 'Batería después, en %',
    jankPercent: 'Jank (fluidez de la app), en %',
    createdAt: 'Fecha',
    appPackage: 'Paquete de la app',
    deviceName: 'Nombre del dispositivo',
    tier: 'Gama del dispositivo (alta/media/baja)',
    osVersion: 'Versión de Android',
    result: 'Resultado del dispositivo',
  };

  // Guardrail determinístico: probado que el modelo, al pedirle una acción sobre
  // la tabla, a veces "inventa" un ordenar/ocultar en vez de reconocer que en
  // realidad el usuario está pidiendo un reporte de OTRO tipo (ej: "dame el
  // resumen de mis flujos guardados" mientras se ve una tabla de rendimiento
  // devolvía ordenar por jankPercent). Si el texto menciona un año explícito, u
  // otro tipo de reporte cuyas columnas no son las que están en pantalla, ni
  // siquiera llamamos al modelo — es sin dudas un pedido de reporte nuevo.
  private detectaPedidoDeOtroReporte(instruccion: string, columnas: string[]): boolean {
    const texto = instruccion.toLowerCase();
    if (/\b(19|20)\d{2}\b/.test(texto)) return true;
    if (/resumen general|todo lo que hice|resumen de todo/.test(texto)) return true;
    if (/\brendimiento\b/.test(texto) && !columnas.includes('cpuMs')) return true;
    if (/\bflujos?\b/.test(texto) && !columnas.includes('appPackage')) return true;
    if (
      (/\bportabilidad\b/.test(texto) || /gama\s+(alta|media|baja)/.test(texto) || /\bdispositivos?\b/.test(texto)) &&
      !columnas.includes('deviceName')
    ) {
      return true;
    }
    return false;
  }

  async classifyTableCommand(instruccion: string, columnas: string[]): Promise<{
    accion: 'ordenar' | 'ocultar_columna' | 'mostrar_columna' | 'nuevo_reporte';
    columna: string | null;
    direccion: 'asc' | 'desc' | null;
  }> {
    if (this.detectaPedidoDeOtroReporte(instruccion, columnas)) {
      return { accion: 'nuevo_reporte', columna: null, direccion: null };
    }

    const listado = columnas
      .map((c) => `"${c}" = ${ReportsService.ETIQUETAS_COLUMNA[c] || c}`)
      .join('\n');
    const prompt = `Sos un asistente que interpreta comandos de voz o texto sobre una tabla de datos que YA está en pantalla, con estas columnas (nombre técnico = significado en español):
${listado}

El usuario dijo: "${instruccion}"

Un verbo de eliminar/sacar/ocultar/quitar SEGUIDO DIRECTAMENTE del nombre o significado de una columna (por ejemplo "elimina resultado", "sacá resultado", "quitá la batería") YA CUENTA como pedido de ocultar esa columna — el usuario NO necesita decir la palabra "columna" para que cuente. Lo mismo para mostrar/volver a mostrar.

Un pedido de "ordenar" puede ser INDIRECTO, sin decir la palabra "ordenar": si el usuario pide poner primero los casos con MÁS de algo numérico (ej: "quiero ver primero los que tienen más jank", "los de mayor batería primero"), es "ordenar" esa columna con dirección "desc". Si pide los de MENOS, es "asc". Si pide poner primero un caso puntual de una columna que es sí/no (ej: "poné primero los que fallaron", "mostrame primero los que pasaron"), es "ordenar" por esa columna booleana (nunca "ocultar_columna" — el usuario quiere VER esos casos primero, no esconder la columna): "asc" si lo que pide ver primero es el caso negativo/falló, "desc" si es el caso positivo/pasó.

Para CUALQUIER OTRA COSA — si pide un tipo de dato distinto (rendimiento/portabilidad/flujos), otra fecha, u otro reporte completo, y NO hay ningún verbo de ocultar/mostrar/ordenar apuntando a una columna — respondé accion "nuevo_reporte". Ante la duda entre dos reportes distintos (no entre una acción de tabla y nuevo reporte), "nuevo_reporte" es la respuesta más segura.

El usuario nombra la columna por su SIGNIFICADO EN ESPAÑOL (ej: "resultado" es la columna "passed", NO "summary"; "fecha" es "createdAt"; "batería" antes de la prueba es "batteryBefore"). Elegí el nombre técnico (el de la izquierda del "=") de la columna cuyo significado más se le parezca a lo que pidió el usuario. Si ninguna columna de la lista tiene sentido con lo que pidió, respondé "nuevo_reporte".

Ejemplos:
- "elimina resultado" -> {"accion": "ocultar_columna", "columna": "passed", "direccion": null}
- "sacá la columna de resumen" -> {"accion": "ocultar_columna", "columna": "summary", "direccion": null}
- "volvé a mostrar la batería de antes" -> {"accion": "mostrar_columna", "columna": "batteryBefore", "direccion": null}
- "ordename por fecha de mayor a menor" -> {"accion": "ordenar", "columna": "createdAt", "direccion": "desc"}
- "quiero ver primero los que tienen más jank" -> {"accion": "ordenar", "columna": "jankPercent", "direccion": "desc"}
- "poné primero los que fallaron" -> {"accion": "ordenar", "columna": "passed", "direccion": "asc"}
- "mostrame primero los que pasaron" -> {"accion": "ordenar", "columna": "passed", "direccion": "desc"}
- "quiero ver mis pruebas de portabilidad" -> {"accion": "nuevo_reporte", "columna": null, "direccion": null}

Respondé SOLO JSON: {"accion": "ordenar|ocultar_columna|mostrar_columna|nuevo_reporte", "columna": "el nombre técnico de una de las columnas de la lista, o null", "direccion": "asc|desc|null"}`;
    try {
      const result = await this.ask(prompt);
      const accion = ['ordenar', 'ocultar_columna', 'mostrar_columna', 'nuevo_reporte'].includes(result.accion) ? result.accion : 'nuevo_reporte';
      const columna = columnas.includes(result.columna) ? result.columna : null;
      const direccion = result.direccion === 'asc' || result.direccion === 'desc' ? result.direccion : null;
      if (accion !== 'nuevo_reporte' && !columna) return { accion: 'nuevo_reporte', columna: null, direccion: null };
      return { accion, columna, direccion };
    } catch {
      return { accion: 'nuevo_reporte', columna: null, direccion: null };
    }
  }

  async generateReport(userId: string, text: string, desdeOverride?: string, hastaOverride?: string) {
    const clasificado = await this.classify(text);
    const desde = desdeOverride || clasificado.desde;
    const hasta = hastaOverride || clasificado.hasta;
    const tipo = clasificado.tipo;

    let total: number;
    let filas: any[];
    let datos: any;

    if (tipo === 'rendimiento') {
      ({ total, filas, datos } = await this.fetchRendimiento(userId, desde, hasta));
    } else if (tipo === 'portabilidad') {
      ({ total, filas, datos } = await this.fetchPortabilidad(userId, desde, hasta));
    } else if (tipo === 'flujos') {
      ({ total, filas, datos } = await this.fetchFlujos(userId, desde, hasta));
    } else {
      const [r, p, f] = await Promise.all([
        this.fetchRendimiento(userId, desde, hasta),
        this.fetchPortabilidad(userId, desde, hasta),
        this.fetchFlujos(userId, desde, hasta),
      ]);
      total = r.total + p.total + f.total;
      filas = [...r.filas, ...p.filas, ...f.filas];
      datos = { rendimiento: r.datos, portabilidad: p.datos, flujos: f.datos, total };
    }

    const resumen = await this.narrar(tipo, datos);
    return { tipo, desde, hasta, resumen, total, filas };
  }
}
