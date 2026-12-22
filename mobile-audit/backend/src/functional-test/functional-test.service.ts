import { Injectable, Logger } from '@nestjs/common';
import { exec, execFile, spawn } from 'child_process';
import { promisify } from 'util';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import * as crypto from 'crypto';
import { ApkService } from '../apk/apk.service';
import { PerformanceService } from '../performance/performance.service';

const execAsync = promisify(exec);
const execFileAsync = promisify(execFile);

const SCREENSHOTS_DIR = path.join(process.cwd(), 'uploads', 'screenshots');
const FLOWS_DIR = path.join(process.cwd(), 'uploads', 'flows');

@Injectable()
export class FunctionalTestService {
  private readonly logger = new Logger(FunctionalTestService.name);
  private adbPathCache: string | null = null;

  constructor(
    private readonly apkService: ApkService,
    private readonly performanceService: PerformanceService,
  ) {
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
      }
    }
    return null;
  }

  private adbBase(adb: string, serial?: string): string {
    return serial ? `"${adb}" -s ${serial}` : `"${adb}"`;
  }

  async listDevices(): Promise<{ serial: string; model: string }[]> {
    const adb = await this.resolveAdb();
    if (!adb) return [];
    try {
      const { stdout } = await execAsync(`"${adb}" devices -l`);
      const lines = stdout.split('\n').slice(1).map((l) => l.trim()).filter((l) => l && l.includes('device'));
      return lines.map((line) => {
        const serial = line.split(/\s+/)[0];
        const model = (line.match(/model:(\S+)/) || [])[1] || serial;
        return { serial, model: model.replace(/_/g, ' ') };
      });
    } catch {
      return [];
    }
  }

  private maestroHome(): string {
    return path.join(process.cwd(), 'tools', 'maestro');
  }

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

  private watchAndAcceptMiuiInstallPrompt(adb: string, serial?: string): () => void {
    let stopped = false;
    const base = this.adbBase(adb, serial);
    (async () => {
      while (!stopped) {
        try {
          // Se filtra en el teléfono: el volcado entero, varias veces por segundo, satura el túnel USB.
          const { stdout: focus } = await execAsync(`${base} shell "dumpsys activity activities | grep -m1 AdbInstallActivity || true"`);
          if (/AdbInstallActivity/.test(focus)) {
            const nodes = await this.screenNodesOnce(adb, serial);
            const tap = (n?: { bounds: [number, number, number, number] | null }) => {
              if (!n?.bounds) return Promise.resolve();
              const [x1, y1, x2, y2] = n.bounds;
              return execAsync(`${base} shell input tap ${Math.round((x1 + x2) / 2)} ${Math.round((y1 + y2) / 2)}`).catch(() => {});
            };
            const recordar = nodes.find((n) => n.clickable && /recordar mi elecci[oó]n/i.test(n.text));
            const instalar = nodes.find((n) => n.clickable && n.text.trim().toLowerCase() === 'instalar');
            await Promise.all([tap(recordar), tap(instalar)]);
            if (instalar) {
              this.logger.log(`[miui-install] Diálogo "Instalar vía USB" detectado y aceptado automáticamente${serial ? ` (${serial})` : ''}.`);
              await new Promise((r) => setTimeout(r, 800));
            }
          }
        } catch {
        }
        await new Promise((r) => setTimeout(r, 1000));
      }
    })();
    return () => {
      stopped = true;
    };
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

  async runSmokeTest(apkId: string, flowYaml?: string, serial?: string) {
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

    const base = this.adbBase(adb, serial);
    const steps: { step: string; ok: boolean; detail?: string }[] = [];

    try {
      const instalar = () => execAsync(`${base} install -r "${apk.filePath}"`, { maxBuffer: 1024 * 1024 * 20 });
      // "protocol fault" es un corte de la conexión con adb, no un rechazo del teléfono: se reintenta una vez.
      const { stdout } = await instalar().catch((err) => {
        if (/protocol fault/i.test(err.message)) return instalar();
        throw err;
      });
      steps.push({ step: 'install', ok: /Success/i.test(stdout), detail: stdout.trim() });
    } catch (err: any) {
      steps.push({ step: 'install', ok: false, detail: err.message });
      return { available: true, packageName, steps, passed: false, screenshot: null };
    }

    let flow = flowYaml?.trim() || this.defaultFlow(packageName);
    // En fabricantes como Realme, Oppo o Xiaomi (ColorOS/MIUI en Android 11), "clearState: true"
    // ejecuta "pm clear" vía adb shell, lo cual arroja java.lang.SecurityException (CLEAR_APP_USER_DATA).
    // Reemplazamos por un inicio limpio con am force-stop para que sea 100% compatible.
    if (/clearState:\s*true/i.test(flow)) {
      flow = flow.replace(/-?\s*launchApp:\s*[\r\n]+\s*clearState:\s*true/g, '- launchApp');
      flow = flow.replace(/\s*clearState:\s*true/g, '');
    }
    await execAsync(`${base} shell am force-stop ${packageName}`).catch(() => {});

    const flowFile = path.join(FLOWS_DIR, `${crypto.randomUUID()}.yaml`);
    fs.writeFileSync(flowFile, flow, 'utf-8');

    await execAsync(`${base} logcat -c`).catch(() => {});

    const stopWatcher = this.watchAndAcceptMiuiInstallPrompt(adb, serial);
    let maestroOutput = '';
    let maestroPassed = false;
    let performance: any = null;
    let ai: Promise<{ funcionalidad: string; resultado: string }> | null = null;
    try {
      const { perf, result } = await this.performanceService.measureDuringFlow(
        packageName,
        async () => {
          const r = await this.runMaestroFlow(maestroHome, flowFile, serial);
          // La IA tarda más de 20 s: si el flujo pasó se la llama ya, y responde mientras se baja y analiza
          // la traza. Sin leer la pantalla, porque Maestro todavía no la soltó y uiautomator se cae.
          if (r.passed) ai = this.classify(flow, true, '');
          return r;
        },
        serial,
      );
      performance = perf;
      maestroOutput = result.output;
      maestroPassed = result.passed;
      steps.push({ step: 'maestro-flow', ok: maestroPassed, detail: maestroOutput.slice(-2000) });
    } catch (err: any) {
      steps.push({ step: 'maestro-flow', ok: false, detail: err.message });
    } finally {
      stopWatcher();
      fs.unlink(flowFile, () => {});
    }

    let crashLog: string | null = null;
    try {
      const { stdout } = await execAsync(`${base} logcat -d -b crash`, { maxBuffer: 1024 * 1024 * 10 });
      // Solo cuentan los crashes de la app auditada: el registro trae los de todo el teléfono.
      if (stdout.includes(packageName)) {
        crashLog = stdout.slice(-3000);
      }
    } catch {
    }
    steps.push({ step: 'crash-log-check', ok: !crashLog, detail: crashLog ? 'Se encontró un stack trace de crash.' : undefined });

    const screenshotFile = `${crypto.randomUUID()}.png`;
    let screenshotSaved = false;
    try {
      const args = serial ? ['-s', serial, 'exec-out', 'screencap', '-p'] : ['exec-out', 'screencap', '-p'];
      const { stdout } = await execFileAsync(adb, args, {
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
    // Si hubo un crash, lo que la IA dijo antes de conocerlo ya no vale: se le vuelve a preguntar.
    const analisis = await (ai && passed === maestroPassed ? ai : this.classify(flow, passed, await this.screenText(adb, serial)));
    if (ai && analisis.funcionalidad.startsWith('Sin clasificar')) {
      analisis.resultado = (await this.screenText(adb, serial)) || analisis.resultado;
    }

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
      funcionalidad: analisis.funcionalidad,
      resultado: analisis.resultado,
      performance,
    };
  }

  async runOnAllConnectedDevices(apkId: string, flowYaml?: string) {
    const devices = await this.listDevices();
    if (!devices.length) {
      return { available: false, message: 'No hay ningún dispositivo conectado por USB.' };
    }
    const results = await Promise.all(
      devices.map(async (d) => {
        const result = await this.runSmokeTest(apkId, flowYaml, d.serial);
        return { serial: d.serial, model: d.model, ...result };
      }),
    );
    return { available: true, devices: results };
  }

  private async screenText(adb: string, serial?: string): Promise<string> {
    try {
      const { stdout } = await execAsync(`${this.adbBase(adb, serial)} shell -tt uiautomator dump /dev/tty`, { maxBuffer: 1024 * 1024 * 10 });
      const texts = [...stdout.matchAll(/text="([^"]*)"/g)].map((m) => m[1]).filter(Boolean);
      return Array.from(new Set(texts)).join(' | ');
    } catch {
      return '';
    }
  }

  private async classify(flowYaml: string, passed: boolean, pantalla: string): Promise<{ funcionalidad: string; resultado: string }> {
    const prompt = `Este es un flujo de prueba de una app mobile (Maestro YAML):\n${flowYaml}\nResultado: ${passed ? 'se completó sin errores' : 'falló algún paso'}.${pantalla ? `\nTexto visible en pantalla al terminar: "${pantalla}".` : ''}\nRespondé SOLO JSON en español: {"funcionalidad": "nombre corto de la funcionalidad probada", "resultado": "qué pasó, en menos de 12 palabras"}.`;
    try {
      const res = await fetch(`${(process.env.OLLAMA_URL || 'http://localhost:11434').replace(/\/$/, '')}/api/generate`, {
        method: 'POST',
        body: JSON.stringify({ model: process.env.OLLAMA_MODEL || 'llama3.1:8b', format: 'json', stream: false, prompt }),
      });
      const data: any = await res.json();
      return JSON.parse(data.response);
    } catch {
      return { funcionalidad: 'Sin clasificar (Ollama no disponible)', resultado: pantalla || (passed ? 'Flujo completado.' : 'Flujo falló.') };
    }
  }

  private defaultFlow(packageName: string): string {
    return `appId: ${packageName}\n---\n- launchApp\n- waitForAnimationToEnd\n- takeScreenshot: mobile-audit-default\n`;
  }

  private runMaestroFlow(maestroHome: string, flowFile: string, serial?: string): Promise<{ output: string; passed: boolean }> {
    return new Promise((resolve) => {
      const java = this.resolveJava();
      const classpath = path.join(maestroHome, 'lib', '*');
      const args = [
        '--enable-native-access=ALL-UNNAMED',
        '-classpath',
        classpath,
        'maestro.cli.AppKt',
        'test',
        ...(serial ? ['--udid', serial] : []),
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
      }, 300000); // por el túnel USB al servidor cada paso tarda varios segundos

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
    const safe = path.basename(filename);
    const fullPath = path.join(SCREENSHOTS_DIR, safe);
    return fs.existsSync(fullPath) ? fullPath : null;
  }

  private async screenNodesOnce(
    adb: string,
    serial?: string,
  ): Promise<{ text: string; className: string; password: boolean; clickable: boolean; bounds: [number, number, number, number] | null }[]> {
    try {
      const { stdout } = await execAsync(`${this.adbBase(adb, serial)} shell -tt uiautomator dump /dev/tty`, { maxBuffer: 1024 * 1024 * 10 });
      const nodes: { text: string; className: string; password: boolean; clickable: boolean; bounds: [number, number, number, number] | null }[] = [];
      const re = /<node[^>]*>/g;
      let m;
      while ((m = re.exec(stdout))) {
        const text = (m[0].match(/text="([^"]*)"/) || [])[1];
        const className = (m[0].match(/class="([^"]*)"/) || [])[1] || '';
        const password = /password="true"/.test(m[0]);
        const clickable = /clickable="true"/.test(m[0]);
        const boundsMatch = (m[0].match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/) || []).slice(1).map(Number);
        const bounds = boundsMatch.length === 4 ? ([boundsMatch[0], boundsMatch[1], boundsMatch[2], boundsMatch[3]] as [number, number, number, number]) : null;
        if (text) nodes.push({ text, className, password, clickable, bounds });
      }
      return nodes;
    } catch {
      return [];
    }
  }
}
