import { Injectable, Logger } from '@nestjs/common';
import { exec } from 'child_process';
import { promisify } from 'util';
import { ApkService } from '../apk/apk.service';

const execAsync = promisify(exec);

/**
 * Integración con Firebase Test Lab: corre la app en dispositivos y versiones de Android
 * REALES (o virtuales) en la nube de Google, para probar portabilidad/conectividad en
 * hardware de verdad sin necesitar un emulador local.
 *
 * Requiere que EL USUARIO tenga:
 *   1. gcloud CLI instalado (https://cloud.google.com/sdk/docs/install).
 *   2. Un proyecto de Firebase/Google Cloud propio con facturación habilitada
 *      (Test Lab tiene cuota gratuita diaria limitada en el plan Spark/Blaze).
 *   3. Autenticado localmente: `gcloud auth login` y `gcloud config set project <tu-proyecto>`.
 *
 * Yo no puedo crear esa cuenta ni autenticarme en tu nombre, así que este módulo delega en
 * el gcloud CLI ya configurado en la máquina donde corra el backend.
 */
@Injectable()
export class FtlService {
  private readonly logger = new Logger(FtlService.name);

  constructor(private readonly apkService: ApkService) {}

  async status() {
    try {
      await execAsync('gcloud --version');
    } catch {
      return {
        available: false,
        message:
          'gcloud CLI no está instalado. Instalalo desde https://cloud.google.com/sdk/docs/install para poder usar Firebase Test Lab.',
      };
    }
    try {
      const { stdout: project } = await execAsync('gcloud config get-value project');
      if (!project.trim() || project.includes('unset')) {
        return {
          available: false,
          message:
            'gcloud está instalado pero no tenés un proyecto configurado. Corré: gcloud auth login && gcloud config set project TU_PROYECTO',
        };
      }
      return { available: true, project: project.trim() };
    } catch (err: any) {
      return { available: false, message: err.message };
    }
  }

  /**
   * Catálogo real de dispositivos y versiones de Android que Google ofrece en Test Lab.
   * Sirve para elegir contra qué versiones de sistema operativo probar portabilidad real,
   * más allá del análisis estático que ya hace el módulo de Portabilidad.
   */
  async listDeviceCatalog() {
    const st = await this.status();
    if (!st.available) return st;
    try {
      const { stdout } = await execAsync('gcloud firebase test android models list --format=json', {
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
   * Corre un test tipo "Robo" (exploración automática, sin necesidad de escribir un script de
   * pruebas) contra una lista de perfiles dispositivo+versión de Android reales en la nube.
   * Devuelve el resultado por cada combinación: Passed / Failed / Inconclusive, más el link
   * al detalle completo (logs, video, crashes) en la consola de Firebase.
   */
  async runRoboTest(apkId: string, devices: { model: string; version: string }[]) {
    const st = await this.status();
    if (!st.available) return st;

    const apk = this.apkService.get(apkId);
    const deviceFlags = devices
      .map((d) => `--device model=${d.model},version=${d.version},locale=en,orientation=portrait`)
      .join(' ');

    const cmd = `gcloud firebase test android run --type=robo --app="${apk.filePath}" ${deviceFlags} --timeout 5m --format=json`;

    try {
      const { stdout } = await execAsync(cmd, { maxBuffer: 1024 * 1024 * 20, timeout: 15 * 60 * 1000 });
      const result = JSON.parse(stdout);
      return { available: true, raw: result };
    } catch (err: any) {
      return { available: true, error: err.message, command: cmd };
    }
  }
}
