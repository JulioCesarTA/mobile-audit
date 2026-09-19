import { Injectable, Logger } from '@nestjs/common';
import { exec, execFile, spawn } from 'child_process';
import { promisify } from 'util';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import * as crypto from 'crypto';
import { ApkService } from '../apk/apk.service';

const execAsync = promisify(exec);
const execFileAsync = promisify(execFile);

const SCREENSHOTS_DIR = path.join(process.cwd(), 'uploads', 'screenshots');
const FLOWS_DIR = path.join(process.cwd(), 'uploads', 'flows');

/**
 * Pruebas de funcionalidad con Maestro (https://maestro.mobile.dev), un framework de testing de
 * UI mobile open source. A diferencia de lanzar la app con `monkey` y solo mirar si sigue viva,
 * Maestro corre un FLUJO de pasos reales (tocar botones, escribir texto, verificar que algo
 * aparezca en pantalla) definido en YAML, así se puede probar de verdad un recorrido como
 * "abrir → buscar producto → agregarlo al carrito → ir a pagar", no solo "la app no crasheó".
 *
 * Si no se manda un flujo propio, se genera uno mínimo (`launchApp` + captura de pantalla) que
 * funciona con cualquier app sin necesitar conocer sus textos/IDs de antemano.
 */
@Injectable()
export class FunctionalTestService {
  private readonly logger = new Logger(FunctionalTestService.name);
  private adbPathCache: string | null = null;

  constructor(private readonly apkService: ApkService) {
    if (!fs.existsSync(SCREENSHOTS_DIR)) fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
    if (!fs.existsSync(FLOWS_DIR)) fs.mkdirSync(FLOWS_DIR, { recursive: true });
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

  /** Carpeta raíz de Maestro (contiene bin/ y lib/*.jar). */
  private maestroHome(): string {
    return path.join(process.cwd(), 'tools', 'maestro');
  }

  /**
   * En vez de ejecutar `maestro.bat`/`maestro`, llamamos a `java` directo con el mismo
   * classpath que arma el `.bat` por dentro (`maestro.cli.AppKt` con `lib/*` en el classpath).
   * Evitamos así el infierno de citado de `cmd.exe` en Windows: `spawn()` no puede correr un
   * `.bat` directo (falla con "spawn EINVAL"), y ni `shell: true` ni `cmd.exe /c` lo resuelven
   * bien cuando la ruta tiene espacios (como acá, "New folder") — cmd.exe corta el string ahí
   * pase lo que pase. Invocando `java.exe` como cualquier otro binario, `spawn` lo cita
   * correctamente solo, sin intermediarios.
   */
  private resolveJava(): string {
    const candidates = [
      process.env.JAVA_HOME && path.join(process.env.JAVA_HOME, 'bin', 'java.exe'),
      process.env.JAVA_HOME && path.join(process.env.JAVA_HOME, 'bin', 'java'),
      'C:\\Program Files\\Android\\Android Studio\\jbr\\bin\\java.exe',
      'java',
    ].filter(Boolean) as string[];
    for (const c of candidates) {
      if (c === 'java' || fs.existsSync(c)) return c;
    }
    return 'java';
  }

  async status() {
    const adb = await this.resolveAdb();
    const maestroHome = this.maestroHome();
    const hasMaestro = fs.existsSync(path.join(maestroHome, 'lib'));
    if (!hasMaestro) {
      return {
        available: false,
        message: `No se encontró Maestro en ${maestroHome}. Bajalo de https://maestro.mobile.dev (ver tools/maestro/README.md).`,
      };
    }
    if (!adb) {
      return { available: false, message: 'No se encontró adb. Instalá Android Platform Tools.' };
    }
    return { available: true, maestroHome, java: this.resolveJava() };
  }

  async runSmokeTest(apkId: string, flowYaml?: string) {
    const adb = await this.resolveAdb();
    const maestroHome = this.maestroHome();
    if (!adb || !fs.existsSync(path.join(maestroHome, 'lib'))) {
      return { available: false, message: 'Falta adb o Maestro. Ver /functional-test/status.' };
    }

    const apk = this.apkService.get(apkId);
    const packageName = apk.manifest?.package;
    if (!packageName) {
      return { available: true, error: 'No se pudo determinar el nombre de paquete del APK.' };
    }

    const steps: { step: string; ok: boolean; detail?: string }[] = [];

    // 1. Instalar (o reinstalar) el APK.
    try {
      const { stdout } = await execAsync(`"${adb}" install -r "${apk.filePath}"`, { maxBuffer: 1024 * 1024 * 20 });
      steps.push({ step: 'install', ok: /Success/i.test(stdout), detail: stdout.trim() });
    } catch (err: any) {
      steps.push({ step: 'install', ok: false, detail: err.message });
      return { available: true, packageName, steps, passed: false, screenshot: null };
    }

    // 2. Armar el flujo YAML: el que mandó el usuario, o uno mínimo por default.
    const flow = flowYaml?.trim() || this.defaultFlow(packageName);
    const flowFile = path.join(FLOWS_DIR, `${crypto.randomUUID()}.yaml`);
    fs.writeFileSync(flowFile, flow, 'utf-8');

    // 3. Limpiar logcat para solo ver lo que pase de acá en adelante.
    await execAsync(`"${adb}" logcat -c`).catch(() => {});

    // 4. Correr el flujo con Maestro.
    let maestroOutput = '';
    let maestroPassed = false;
    try {
      const result = await this.runMaestroFlow(maestroHome, flowFile);
      maestroOutput = result.output;
      maestroPassed = result.passed;
      steps.push({ step: 'maestro-flow', ok: maestroPassed, detail: maestroOutput.slice(-2000) });
    } catch (err: any) {
      steps.push({ step: 'maestro-flow', ok: false, detail: err.message });
    } finally {
      fs.unlink(flowFile, () => {});
    }

    // 5. Revisar logcat en busca de un crash real.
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

    const passed = maestroPassed && !crashLog;

    return {
      available: true,
      packageName,
      steps,
      passed,
      crashLog,
      summary: passed
        ? 'El flujo de Maestro se completó sin errores y no se detectó ningún crash.'
        : crashLog
          ? 'Se encontró un stack trace de crash durante o después del flujo.'
          : 'El flujo de Maestro no se completó (algún paso falló o no encontró lo que buscaba en pantalla).',
      screenshot: screenshotSaved ? `/functional-test/screenshot/${screenshotFile}` : null,
    };
  }

  /** Flujo mínimo que funciona con cualquier app sin conocer sus textos/IDs de antemano. */
  private defaultFlow(packageName: string): string {
    return `appId: ${packageName}\n---\n- launchApp\n- waitForAnimationToEnd\n- takeScreenshot: mobile-audit-default\n`;
  }

  private runMaestroFlow(maestroHome: string, flowFile: string): Promise<{ output: string; passed: boolean }> {
    return new Promise((resolve) => {
      const java = this.resolveJava();
      const classpath = path.join(maestroHome, 'lib', '*');
      const args = [
        '--enable-native-access=ALL-UNNAMED',
        '-classpath',
        classpath,
        'maestro.cli.AppKt',
        'test',
        flowFile,
      ];

      const proc = spawn(java, args, {
        env: { ...process.env, MAESTRO_CLI_NO_ANALYTICS: '1', MAESTRO_CLI_ANALYSIS_NOTIFICATION_DISABLED: 'true' },
      });
      let output = '';
      proc.stdout.on('data', (d) => (output += d.toString()));
      proc.stderr.on('data', (d) => (output += d.toString()));

      const timeout = setTimeout(() => {
        proc.kill();
        resolve({ output: output + '\n[timeout esperando a Maestro]', passed: false });
      }, 120000);

      proc.on('close', (code) => {
        clearTimeout(timeout);
        resolve({ output, passed: code === 0 });
      });
      proc.on('error', (err) => {
        clearTimeout(timeout);
        resolve({ output: output + `\n[error: ${err.message}]`, passed: false });
      });
    });
  }

  getScreenshotPath(filename: string): string | null {
    const safe = path.basename(filename); // evita path traversal
    const fullPath = path.join(SCREENSHOTS_DIR, safe);
    return fs.existsSync(fullPath) ? fullPath : null;
  }
}
