import { Injectable, Logger } from '@nestjs/common';
import { exec } from 'child_process';
import { promisify } from 'util';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { ApkService } from '../apk/apk.service';

const execAsync = promisify(exec);

export interface DeviceSpec {
  model: string;
  version: string;
}

/**
 * Portabilidad medida con Firebase Test Lab: en vez de inferir compatibilidad leyendo el
 * manifest (min/targetSdk), esto instala y corre la app de verdad en dispositivos y versiones
 * de Android REALES en la nube de Google, y reporta si efectivamente arrancó en cada uno.
 *
 * Requiere que la máquina donde corre este backend tenga:
 *   1. `gcloud` CLI instalado.
 *   2. Autenticado con una cuenta de Google Cloud propia: `gcloud auth login`.
 *   3. Un proyecto con Firebase/Test Lab habilitado: `gcloud config set project TU_PROYECTO`.
 * El plan gratuito Spark alcanza para probar, con una cuota diaria limitada de minutos de test.
 */
@Injectable()
export class PortabilityService {
  private readonly logger = new Logger(PortabilityService.name);
  private gcloudPathCache: string | null = null;

  constructor(private readonly apkService: ApkService) {}

  private async resolveGcloud(): Promise<string | null> {
    if (this.gcloudPathCache) return this.gcloudPathCache;
    const candidates = [
      process.env.GCLOUD_PATH,
      'gcloud',
      path.join(os.homedir(), 'AppData', 'Local', 'Google', 'Cloud SDK', 'google-cloud-sdk', 'bin', 'gcloud.cmd'),
      '/usr/lib/google-cloud-sdk/bin/gcloud',
    ].filter(Boolean) as string[];
    for (const candidate of candidates) {
      try {
        await execAsync(`"${candidate}" --version`);
        this.gcloudPathCache = candidate;
        return candidate;
      } catch {
        // siguiente candidato
      }
    }
    return null;
  }

  async status() {
    const gcloud = await this.resolveGcloud();
    if (!gcloud) {
      return {
        available: false,
        message: 'gcloud CLI no está instalado. Instalalo desde https://cloud.google.com/sdk/docs/install.',
      };
    }
    try {
      const { stdout: project } = await execAsync(`"${gcloud}" config get-value project`);
      const clean = project.trim();
      if (!clean || clean.includes('unset')) {
        return {
          available: false,
          message: 'gcloud está instalado pero no tenés proyecto configurado. Corré: gcloud auth login && gcloud config set project TU_PROYECTO',
        };
      }
      const { stdout: accounts } = await execAsync(`"${gcloud}" auth list --format=json`);
      const parsed = JSON.parse(accounts || '[]');
      if (!parsed.length) {
        return { available: false, message: 'gcloud no tiene ninguna cuenta autenticada. Corré: gcloud auth login' };
      }
      return { available: true, project: clean, account: parsed[0]?.account };
    } catch (err: any) {
      return { available: false, message: err.message };
    }
  }

  /** Catálogo real de dispositivos/versiones de Android que ofrece Firebase Test Lab. */
  async listDeviceCatalog() {
    const st = await this.status();
    if (!st.available) return st;
    const gcloud = await this.resolveGcloud();
    try {
      const { stdout } = await execAsync(`"${gcloud}" firebase test android models list --format=json`, {
        maxBuffer: 1024 * 1024 * 10,
      });
      const models = JSON.parse(stdout);
      return {
        available: true,
        models: models.map((m: any) => ({
          id: m.id,
          name: m.name,
          form: m.form,
          supportedVersionIds: m.supportedVersionIds,
        })),
      };
    } catch (err: any) {
      return { available: true, error: err.message };
    }
  }

  /**
   * Si no se especifica una lista de dispositivos, arma un default razonable: hasta 4
   * combinaciones modelo+versión virtuales que cubren el rango de versiones de Android
   * disponible hoy en el catálogo (la más vieja, la más nueva, y dos intermedias).
   */
  private async pickDefaultDevices(): Promise<DeviceSpec[]> {
    const catalog: any = await this.listDeviceCatalog();
    if (!catalog.available || !catalog.models?.length) {
      // Fallback fijo si no se pudo consultar el catálogo (igual gcloud va a validar en la corrida real).
      return [
        { model: 'Pixel2', version: '28' },
        { model: 'Pixel2', version: '30' },
        { model: 'Pixel6', version: '33' },
      ];
    }
    const virtual = catalog.models.filter((m: any) => m.form === 'VIRTUAL' && m.supportedVersionIds?.length);
    const allVersions = Array.from(new Set(virtual.flatMap((m: any) => m.supportedVersionIds.map(Number)))).sort(
      (a: any, b: any) => a - b,
    ) as number[];
    if (!allVersions.length) return [];

    const pick = (v: number) =>
      virtual.find((m: any) => m.supportedVersionIds.includes(String(v)));

    const targets = [
      allVersions[0],
      allVersions[Math.floor(allVersions.length * 0.33)],
      allVersions[Math.floor(allVersions.length * 0.66)],
      allVersions[allVersions.length - 1],
    ];

    const devices: DeviceSpec[] = [];
    const seen = new Set<string>();
    for (const v of targets) {
      const model = pick(v);
      if (!model) continue;
      const key = `${model.id}-${v}`;
      if (seen.has(key)) continue;
      seen.add(key);
      devices.push({ model: model.id, version: String(v) });
    }
    return devices;
  }

  async analyzeFromApk(apkId: string, devices?: DeviceSpec[]) {
    const apk = this.apkService.get(apkId);
    return this.analyze(apk.filePath, devices, apk.manifest?.package);
  }

  async analyze(apkPath: string, devices?: DeviceSpec[], packageName?: string) {
    const st = await this.status();
    if (!st.available) return st;
    const gcloud = await this.resolveGcloud();

    const targetDevices = devices?.length ? devices : await this.pickDefaultDevices();
    if (!targetDevices.length) {
      return { available: true, error: 'No se pudo armar una lista de dispositivos para probar (catálogo vacío o inaccesible).' };
    }

    const deviceFlags = targetDevices
      .map((d) => `--device model=${d.model},version=${d.version},locale=en,orientation=portrait`)
      .join(' ');
    const cmd = `"${gcloud}" firebase test android run --type=robo --app="${apkPath}" ${deviceFlags} --timeout 5m --format=json`;

    this.logger.log(`Corriendo Firebase Test Lab: ${targetDevices.map((d) => `${d.model}@${d.version}`).join(', ')}`);

    try {
      const { stdout } = await execAsync(cmd, { maxBuffer: 1024 * 1024 * 20, timeout: 15 * 60 * 1000 });
      const raw = JSON.parse(stdout);
      return this.buildCompatibilityReport(packageName, targetDevices, raw);
    } catch (err: any) {
      // gcloud a veces manda el JSON útil igual habiendo terminado con exit code != 0
      // (por ejemplo cuando algún dispositivo del lote falla el robo test).
      const stdout = err.stdout as string | undefined;
      if (stdout) {
        try {
          const raw = JSON.parse(stdout);
          return this.buildCompatibilityReport(packageName, targetDevices, raw);
        } catch {
          // sigue al error genérico
        }
      }
      return { available: true, error: `Fallo la corrida en Firebase Test Lab: ${err.message}`, command: cmd };
    }
  }

  private buildCompatibilityReport(packageName: string | undefined, requested: DeviceSpec[], raw: any) {
    const results = Array.isArray(raw) ? raw : raw?.testResults || raw?.matrices || [raw];
    const matrix = results.map((r: any) => {
      const axis = r.axis_value || r.axisValue || {};
      const outcome = r.outcome || r.testExecutions?.[0]?.testStatus || 'DESCONOCIDO';
      return {
        model: axis.model_id || axis.model || 'desconocido',
        version: axis.version_id || axis.version || 'desconocido',
        outcome,
        passed: /pass/i.test(String(outcome)),
        webViewerUrl: r.web_viewer_url || r.webViewerUrl || null,
      };
    });

    const passedCount = matrix.filter((m: any) => m.passed).length;
    return {
      available: true,
      packageName,
      requestedDevices: requested,
      matrix,
      summary: `${passedCount}/${matrix.length} combinaciones dispositivo+versión pasaron el test.`,
      score: matrix.length ? Math.round((passedCount / matrix.length) * 100) : 0,
    };
  }
}
