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

  /**
   * Portabilidad estática: no ejecuta nada, solo lee lo que el APK ya declara
   * (AndroidManifest.xml + carpetas lib/<abi>/). No depende de gcloud ni de cuota de Firebase
   * Test Lab — corre siempre, al toque, con cualquier APK ya subido.
   *
   * Complementa (no reemplaza) el resultado de Firebase Test Lab: esto dice qué debería andar
   * SEGÚN lo que la app declara; Test Lab confirma si REALMENTE arranca en un dispositivo real.
   */
  analyzeStatic(apkId: string) {
    const apk = this.apkService.get(apkId);
    const manifest = apk.manifest || {};
    if (manifest.parseError) {
      return { available: false, message: `No se pudo leer el manifest: ${manifest.parseError}` };
    }

    const minSdk = Number(manifest?.usesSdk?.minSdkVersion) || null;
    const targetSdk = Number(manifest?.usesSdk?.targetSdkVersion) || null;
    const maxSdk = Number(manifest?.usesSdk?.maxSdkVersion) || null;
    const osRange = {
      minSdk,
      targetSdk,
      maxSdk,
      minAndroid: minSdk ? this.androidVersionName(minSdk) : null,
      targetAndroid: targetSdk ? this.androidVersionName(targetSdk) : null,
    };

    // El único corte real de "corre / no corre" es minSdkVersion (y maxSdkVersion si existe,
    // aunque casi nadie lo declara hoy). targetSdkVersion NO limita en qué versiones anda: solo
    // le dice a Android qué comportamientos/compatibilidad debe aplicar. Lo separamos para no
    // dar a entender que "corre entre minSdk y targetSdk" (falso: puede correr en versiones
    // mucho más nuevas que el target sin problema).
    const runsOn = minSdk
      ? maxSdk
        ? `Desde ${this.androidVersionName(minSdk)} hasta ${this.androidVersionName(maxSdk)}.`
        : `Desde ${this.androidVersionName(minSdk)} en adelante (incluye todas las versiones más nuevas).`
      : 'No se pudo determinar (el manifest no declara minSdkVersion).';
    const doesNotRunOn = minSdk
      ? `Android API ${minSdk - 1} o menor (versiones anteriores a ${this.androidVersionName(minSdk)}) — el sistema operativo bloquea la instalación directamente, no es un bug de la app.${
          maxSdk ? ` Tampoco en versiones más nuevas que ${this.androidVersionName(maxSdk)} (declara maxSdkVersion, algo muy inusual hoy).` : ''
        }`
      : null;
    const targetSdkNote = targetSdk
      ? `El target (${this.androidVersionName(targetSdk)}) no limita en qué versiones corre: solo define qué comportamientos de compatibilidad de Android usa. Podría no beneficiarse de mejoras de versiones más nuevas que el target, pero igual arranca en ellas.`
      : null;

    const archs: string[] = apk.architectures || [];
    const architectures =
      archs.length > 0
        ? archs.map((a) => ({ abi: a, description: this.abiDescription(a) }))
        : [];
    const nativeCodeNote =
      archs.length === 0
        ? 'No se encontraron librerías nativas propias (lib/<abi>/): la app corre sobre ART/bytecode y no depende de una arquitectura de CPU específica.'
        : !archs.some((a) => a.includes('64'))
          ? 'Ojo: solo declara ABIs de 32 bits. Google Play exige que las apps nuevas incluyan una versión de 64 bits; puede fallar la publicación o el rendimiento en equipos que ya no soportan 32 bits.'
          : null;

    const usesFeatures: Array<{ name: string; required?: boolean }> = manifest.usesFeatures || [];
    const requiredFeatures = usesFeatures.filter((f) => f.required !== false);
    const optionalFeatures = usesFeatures.filter((f) => f.required === false);

    return {
      available: true,
      packageName: manifest.package,
      osRange,
      runsOn,
      doesNotRunOn,
      targetSdkNote,
      architectures,
      nativeCodeNote,
      requiredFeatures: requiredFeatures.map((f) => ({
        name: f.name,
        note: 'Hardware/software obligatorio: Google Play oculta la app en dispositivos que no lo tengan.',
      })),
      optionalFeatures: optionalFeatures.map((f) => ({
        name: f.name,
        note: 'Declarado como opcional: la app debe chequear en runtime si está disponible.',
      })),
    };
  }

  private androidVersionName(apiLevel: number): string {
    const table: Record<number, string> = {
      21: '5.0 Lollipop', 22: '5.1 Lollipop', 23: '6.0 Marshmallow', 24: '7.0 Nougat',
      25: '7.1 Nougat', 26: '8.0 Oreo', 27: '8.1 Oreo', 28: '9 Pie', 29: '10',
      30: '11', 31: '12', 32: '12L', 33: '13', 34: '14', 35: '15', 36: '16',
    };
    const name = table[apiLevel];
    return name ? `Android ${name} (API ${apiLevel})` : `API ${apiLevel}`;
  }

  private abiDescription(abi: string): string {
    const table: Record<string, string> = {
      'arm64-v8a': 'ARM 64-bit — la mayoría de los celulares modernos (2017+)',
      'armeabi-v7a': 'ARM 32-bit — celulares viejos/gama baja',
      armeabi: 'ARM 32-bit muy viejo (pre-2011), casi ningún dispositivo actual',
      x86_64: 'Intel/AMD 64-bit — emuladores y algunos Chromebooks/tablets',
      x86: 'Intel/AMD 32-bit — emuladores viejos, muy raro en dispositivos reales',
    };
    return table[abi] || 'Arquitectura no reconocida';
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
      const { stdout, stderr } = await execAsync(cmd, { maxBuffer: 1024 * 1024 * 20, timeout: 15 * 60 * 1000 });
      const raw = JSON.parse(stdout);
      return this.buildCompatibilityReport(packageName, targetDevices, raw, stderr);
    } catch (err: any) {
      // gcloud a veces manda el JSON útil igual habiendo terminado con exit code != 0
      // (por ejemplo cuando algún dispositivo del lote falla el robo test).
      const stdout = err.stdout as string | undefined;
      if (stdout) {
        try {
          const raw = JSON.parse(stdout);
          return this.buildCompatibilityReport(packageName, targetDevices, raw, err.stderr);
        } catch {
          // sigue al error genérico
        }
      }
      return { available: true, error: `Fallo la corrida en Firebase Test Lab: ${err.message}`, command: cmd };
    }
  }

  private buildCompatibilityReport(packageName: string | undefined, requested: DeviceSpec[], raw: any, stderr?: string) {
    // gcloud --format=json solo da un texto plano por eje ("MODEL-VERSION-LOCALE-ORIENTATION"),
    // no un objeto: hay que partirlo. El link al detalle del test tampoco viene en el JSON,
    // solo como texto suelto en stderr ("Test results will be streamed to [URL]"), y es un único
    // link para toda la matriz (todos los dispositivos de esta corrida), no uno por dispositivo.
    const webViewerUrl =
      stderr?.match(/Test results will be streamed to \[\s*(\S+)\s*\]/)?.[1] ||
      stderr?.match(/More details are available at \[\s*(\S+)\s*\]/)?.[1] ||
      null;

    const results = Array.isArray(raw) ? raw : raw?.testResults || raw?.matrices || [raw];
    const matrix = results.map((r: any) => {
      const outcome = r.outcome || r.testExecutions?.[0]?.testStatus || 'DESCONOCIDO';
      let model = 'desconocido';
      let version = 'desconocido';
      const axisValue = r.axis_value || r.axisValue;
      if (typeof axisValue === 'string') {
        // "MediumPhone.arm-30-en-portrait" -> orientation, locale y version son siempre
        // el último, anteúltimo y antepenúltimo campo; el resto (por si el modelo tuviera
        // guiones) es el model id.
        const parts = axisValue.split('-');
        if (parts.length >= 4) {
          version = parts[parts.length - 3];
          model = parts.slice(0, parts.length - 3).join('-');
        }
      } else if (axisValue && typeof axisValue === 'object') {
        model = axisValue.model_id || axisValue.model || model;
        version = axisValue.version_id || axisValue.version || version;
      }
      return {
        model,
        version,
        outcome,
        passed: /pass/i.test(String(outcome)),
        webViewerUrl,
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
