import { Injectable } from '@nestjs/common';
import autocannon = require('autocannon');
import { ApkService } from '../apk/apk.service';

export interface LoadTestOptions {
  connections?: number; // usuarios simultáneos simulados
  duration?: number; // segundos
  method?: 'GET' | 'POST';
}

/**
 * Pruebas de carga reales: dispara N conexiones concurrentes (usuarios simulados) contra un
 * endpoint durante X segundos y mide tiempos de respuesta reales (no estimados), throughput
 * y tasa de errores. Usa autocannon (open source, el mismo motor que usa Fastify para sus
 * propios benchmarks).
 */
@Injectable()
export class LoadTestService {
  constructor(private readonly apkService: ApkService) {}

  async runAgainstApk(apkId: string, options: LoadTestOptions = {}) {
    const apk = this.apkService.get(apkId);
    const url = apk.embeddedUrls[0];
    if (!url) {
      return { error: 'El APK no tiene ninguna URL embebida para probar. Usá /load-test/run con una URL manual.' };
    }
    const result = await this.run(url, options);
    return { apkId, url, ...result };
  }

  async run(url: string, options: LoadTestOptions = {}) {
    const connections = Math.min(options.connections ?? 20, 500); // límite defensivo
    const duration = Math.min(options.duration ?? 10, 60);

    const result = await autocannon({
      url,
      connections,
      duration,
      method: options.method || 'GET',
    });

    return {
      url,
      simulatedUsers: connections,
      durationSeconds: duration,
      requestsCompleted: result.requests.total,
      requestsPerSecond: result.requests.average,
      latencyMs: {
        avg: result.latency.average,
        min: result.latency.min,
        max: result.latency.max,
        p50: result.latency.p50,
        p95: result.latency.p97_5 ?? result.latency.p99,
        p99: result.latency.p99,
      },
      throughputBytesPerSec: result.throughput.average,
      errors: result.errors,
      timeouts: result.timeouts,
      non2xx: result.non2xx,
      statusCodes: {
        '1xx': result['1xx'],
        '2xx': result['2xx'],
        '3xx': result['3xx'],
        '4xx': result['4xx'],
        '5xx': result['5xx'],
      },
      recommendation: this.buildRecommendation(result),
    };
  }

  private buildRecommendation(result: any): string {
    const errorRate = (result.errors + result.timeouts + result.non2xx) / Math.max(result.requests.total, 1);
    if (errorRate > 0.1) {
      return `Alto porcentaje de fallos bajo carga (${(errorRate * 100).toFixed(1)}%): el backend probablemente no soporta esta cantidad de usuarios simultáneos. Revisar límites de conexión, pool de base de datos, o escalar horizontalmente.`;
    }
    if (result.latency.p99 > 2000) {
      return `La latencia p99 supera los 2 segundos bajo carga (${result.latency.p99}ms). Los usuarios en el percentil más lento van a notar demoras. Investigar consultas lentas o cuellos de botella.`;
    }
    return 'El endpoint respondió de forma estable y rápida bajo esta carga simulada.';
  }
}
