import { Injectable, Logger } from '@nestjs/common';
import { exec, execFile } from 'child_process';
import { promisify } from 'util';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import * as crypto from 'crypto';
import { ApkService } from '../apk/apk.service';

const execAsync = promisify(exec);
const execFileAsync = promisify(execFile);

const SCREENSHOTS_DIR = path.join(process.cwd(), 'uploads', 'screenshots');

/**
 * Prueba funcional / smoke test real: instala (si hace falta) el APK en el emulador/dispositivo
 * conectado, lo abre, espera unos segundos, revisa si sigue vivo o crasheó (vía logcat), y saca
 * una captura de pantalla como evidencia. No reemplaza un test de UI completo (eso sería Appium),
 * pero confirma lo básico: ¿la app efectivamente arranca sin explotar?
 */
@Injectable()
export class FunctionalTestService {
  private readonly logger = new Logger(FunctionalTestService.name);
  private adbPathCache: string | null = null;

  constructor(private readonly apkService: ApkService) {
    if (!fs.existsSync(SCREENSHOTS_DIR)) fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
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
        // siguiente
      }
    }
    return null;
  }

  async runSmokeTest(apkId: string, waitSeconds = 6) {
    const adb = await this.resolveAdb();
    if (!adb) {
      return { available: false, message: 'No se encontró adb. Instalá Android Platform Tools (ver README).' };
    }

    const apk = this.apkService.get(apkId);
    const packageName = apk.manifest?.package;
    if (!packageName) {
      return { available: true, error: 'No se pudo determinar el nombre de paquete del APK.' };
    }

    const steps: { step: string; ok: boolean; detail?: string }[] = [];

    // 1. Instalar (o reinstalar) el APK en el dispositivo/emulador conectado.
    try {
      const { stdout } = await execAsync(`"${adb}" install -r "${apk.filePath}"`, { maxBuffer: 1024 * 1024 * 20 });
      steps.push({ step: 'install', ok: /Success/i.test(stdout), detail: stdout.trim() });
    } catch (err: any) {
      steps.push({ step: 'install', ok: false, detail: err.message });
      return { available: true, packageName, steps, crashed: null, screenshot: null };
    }

    // 2. Limpiar logcat para solo ver lo que pase de acá en adelante.
    await execAsync(`"${adb}" logcat -c`).catch(() => {});

    // 3. Lanzar la app por su actividad principal (LAUNCHER), sin necesitar saber el nombre exacto.
    try {
      const { stdout } = await execAsync(
        `"${adb}" shell monkey -p ${packageName} -c android.intent.category.LAUNCHER 1`,
      );
      steps.push({ step: 'launch', ok: !/no activities found/i.test(stdout), detail: stdout.trim() });
    } catch (err: any) {
      steps.push({ step: 'launch', ok: false, detail: err.message });
    }

    // 4. Esperar y ver si el proceso sigue vivo.
    await new Promise((r) => setTimeout(r, waitSeconds * 1000));

    let stillRunning = false;
    try {
      const { stdout } = await execAsync(`"${adb}" shell pidof ${packageName}`);
      stillRunning = stdout.trim().length > 0;
    } catch {
      stillRunning = false;
    }
    steps.push({ step: 'still-running-after-wait', ok: stillRunning });

    // 5. Revisar logcat en busca de un crash real (no solo que el proceso no esté, que puede ser normal).
    let crashLog: string | null = null;
    try {
      const { stdout } = await execAsync(`"${adb}" logcat -d -b crash`, { maxBuffer: 1024 * 1024 * 10 });
      if (stdout.includes(packageName) || /FATAL EXCEPTION/i.test(stdout)) {
        crashLog = stdout.slice(-3000);
      }
    } catch {
      // sin buffer de crash disponible en este dispositivo, no es fatal
    }
    steps.push({ step: 'crash-log-check', ok: !crashLog, detail: crashLog ? 'Se encontró un stack trace de crash.' : undefined });

    // 6. Screenshot como evidencia visual del estado final.
    const screenshotFile = `${crypto.randomUUID()}.png`;
    let screenshotSaved = false;
    try {
      const { stdout } = await execFileAsync(adb, ['exec-out', 'screencap', '-p'], {
        encoding: 'buffer',
        maxBuffer: 1024 * 1024 * 20,
      });
      fs.writeFileSync(path.join(SCREENSHOTS_DIR, screenshotFile), stdout as unknown as Buffer);
      screenshotSaved = true;
    } catch (err: any) {
      steps.push({ step: 'screenshot', ok: false, detail: err.message });
    }
    if (screenshotSaved) steps.push({ step: 'screenshot', ok: true });

    const crashed = crashLog !== null || !stillRunning;

    return {
      available: true,
      packageName,
      steps,
      crashed,
      crashLog,
      summary: crashed
        ? stillRunning
          ? 'La app sigue corriendo pero se encontró un stack trace de crash en el log: revisar, puede ser un error no fatal o de un componente secundario.'
          : 'La app se cerró sola después de lanzarla. Posible crash al iniciar.'
        : 'La app arrancó y siguió corriendo sin errores detectados durante la ventana de prueba.',
      screenshot: screenshotSaved ? `/functional-test/screenshot/${screenshotFile}` : null,
    };
  }

  getScreenshotPath(filename: string): string | null {
    const safe = path.basename(filename); // evita path traversal
    const fullPath = path.join(SCREENSHOTS_DIR, safe);
    return fs.existsSync(fullPath) ? fullPath : null;
  }
}
