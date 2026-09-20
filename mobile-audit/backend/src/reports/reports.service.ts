import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

type Tipo = 'rendimiento' | 'portabilidad' | 'flujos' | 'todo';

const OLLAMA_URL = 'http://localhost:11434/api/generate';
const MODEL = process.env.OLLAMA_REPORTS_MODEL || 'llama3.1:8b';

@Injectable()
export class ReportsService {
  constructor(private readonly prisma: PrismaService) {}

  private async ask(prompt: string): Promise<any> {
    const res = await fetch(OLLAMA_URL, {
      method: 'POST',
      body: JSON.stringify({ model: MODEL, format: 'json', stream: false, prompt }),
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

Si menciona una fecha o rango (hoy, esta semana, este mes, un día puntual), convertilo a fechas ISO (YYYY-MM-DD). Si no menciona nada, "desde" y "hasta" van null.

Respondé SOLO JSON: {"tipo": "rendimiento|portabilidad|flujos|todo", "desde": "YYYY-MM-DD o null", "hasta": "YYYY-MM-DD o null"}`;
    try {
      const result = await this.ask(prompt);
      const tipo: Tipo = ['rendimiento', 'portabilidad', 'flujos', 'todo'].includes(result.tipo) ? result.tipo : 'todo';
      return { tipo, desde: result.desde || null, hasta: result.hasta || null };
    } catch {
      return { tipo: 'todo', desde: null, hasta: null };
    }
  }

  private dateRange(desde: string | null, hasta: string | null) {
    const range: { gte?: Date; lte?: Date } = {};
    if (desde) range.gte = new Date(desde + 'T00:00:00');
    if (hasta) range.lte = new Date(hasta + 'T23:59:59');
    return Object.keys(range).length ? range : undefined;
  }

  private async fetchRendimiento(userId: string, desde: string | null, hasta: string | null) {
    return this.prisma.testRun.findMany({
      where: { userId, ...(this.dateRange(desde, hasta) ? { createdAt: this.dateRange(desde, hasta) } : {}) },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
  }

  private async fetchPortabilidad(userId: string, desde: string | null, hasta: string | null) {
    return this.prisma.portabilityRun.findMany({
      where: { userId, ...(this.dateRange(desde, hasta) ? { createdAt: this.dateRange(desde, hasta) } : {}) },
      orderBy: { createdAt: 'desc' },
      take: 50,
      include: { devices: true },
    });
  }

  private async fetchFlujos(userId: string, desde: string | null, hasta: string | null) {
    return this.prisma.yamlFlow.findMany({
      where: { userId, ...(this.dateRange(desde, hasta) ? { createdAt: this.dateRange(desde, hasta) } : {}) },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
  }

  private async narrar(tipo: Tipo, filas: any[]): Promise<string> {
    if (!filas.length) return 'No encontré nada para ese pedido en el rango de fechas indicado.';

    const prompts: Record<Tipo, string> = {
      rendimiento: `Estas son pruebas funcionales/de rendimiento de una app mobile, en JSON:\n${JSON.stringify(filas)}\nRedactá en español un resumen corto (3-5 líneas) mencionando cuántas pruebas hay, cuántas pasaron, y promedios de CPU/memoria/arranque si están disponibles. Respondé SOLO JSON: {"resumen": "..."}`,
      portabilidad: `Estas son corridas de portabilidad en 3 dispositivos reales (AWS), en JSON:\n${JSON.stringify(filas)}\nRedactá en español un resumen corto (3-5 líneas) sobre cuántas corridas hay y qué tan compatible fue la app por gama de dispositivo. Respondé SOLO JSON: {"resumen": "..."}`,
      flujos: `Estos son flujos YAML de Maestro guardados por el usuario, en JSON:\n${JSON.stringify(filas)}\nRedactá en español un resumen corto (3-5 líneas) sobre cuántos flujos hay y para qué apps/paquetes. Respondé SOLO JSON: {"resumen": "..."}`,
      todo: `Estos son datos combinados de una app de testing mobile, en JSON:\n${JSON.stringify(filas)}\nRedactá en español un resumen corto (3-5 líneas) general. Respondé SOLO JSON: {"resumen": "..."}`,
    };

    try {
      const result = await this.ask(prompts[tipo]);
      return result.resumen || `Encontré ${filas.length} resultado(s).`;
    } catch {
      return `Encontré ${filas.length} resultado(s), pero no pude redactar el resumen (Ollama no disponible).`;
    }
  }

  async generateReport(userId: string, text: string, desdeOverride?: string, hastaOverride?: string) {
    const clasificado = await this.classify(text);
    const desde = desdeOverride || clasificado.desde;
    const hasta = hastaOverride || clasificado.hasta;
    const tipo = clasificado.tipo;

    let filas: any[];
    if (tipo === 'rendimiento') filas = await this.fetchRendimiento(userId, desde, hasta);
    else if (tipo === 'portabilidad') filas = await this.fetchPortabilidad(userId, desde, hasta);
    else if (tipo === 'flujos') filas = await this.fetchFlujos(userId, desde, hasta);
    else {
      const [r, p, f] = await Promise.all([
        this.fetchRendimiento(userId, desde, hasta),
        this.fetchPortabilidad(userId, desde, hasta),
        this.fetchFlujos(userId, desde, hasta),
      ]);
      filas = [...r, ...p, ...f];
    }

    const resumen = await this.narrar(tipo, filas);
    return { tipo, desde, hasta, resumen, filas };
  }
}
