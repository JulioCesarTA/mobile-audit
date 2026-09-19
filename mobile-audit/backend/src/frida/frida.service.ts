import { Injectable, Logger } from '@nestjs/common';
import { exec, spawn } from 'child_process';
import { promisify } from 'util';
import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';
import { ApkService } from '../apk/apk.service';

const execAsync = promisify(exec);
const SCRIPTS_DIR = path.join(process.cwd(), 'frida-scripts');

/**
 * Integración con Frida para instrumentación dinámica (bypass de SSL pinning, hooks en tiempo real).
 *
 * IMPORTANTE: esto usa el módulo `frida` de Python directamente (un script propio en
 * frida-scripts/ssl_bypass_runner.py), NO la CLI `frida-tools` (frida, frida-ls-devices, etc.).
 * La CLI dibuja una consola interactiva con prompt_toolkit que requiere un buffer de consola
 * real de Windows — cuando el proceso lo lanza Node vía child_process (sin terminal asignada,
 * que es exactamente este caso), revienta con "NoConsoleScreenBufferError" aunque todo el resto
 * esté bien instalado. El script Python solo usa print() plano, así que no tiene ese problema.
 *
 * Requiere en la máquina donde corre el backend:
 *   1. Python 3 instalado, con `pip install frida-tools` (trae también el módulo `frida`).
 *   2. Un dispositivo/emulador Android CORRIENDO y con frida-server activo adentro.
 *   3. La app instalada en ese dispositivo/emulador.
 */
@Injectable()
export class FridaService {
  private readonly logger = new Logger(FridaService.name);
  private pythonPathCache: string | null = null;

  constructor(private readonly apkService: ApkService) {}

  /** Encuentra un intérprete de Python utilizable, probando el PATH y ubicaciones típicas de Windows. */
  private async resolvePython(): Promise<string | null> {
    if (this.pythonPathCache) return this.pythonPathCache;

    const candidates = [process.env.PYTHON_PATH, 'python', 'python3', 'py', ...this.findWindowsPythonInstalls()].filter(
      Boolean,
    ) as string[];

    for (const candidate of candidates) {
      try {
        await execAsync(`"${candidate}" --version`);
        this.pythonPathCache = candidate;
        return candidate;
      } catch {
        // probar el siguiente candidato
      }
    }
    return null;
  }

  /** Busca instalaciones de Python bajo %LOCALAPPDATA%\Programs\Python (patrón típico del instalador oficial). */
  private findWindowsPythonInstalls(): string[] {
    if (os.platform() !== 'win32') return [];
    const base = path.join(os.homedir(), 'AppData', 'Local', 'Programs', 'Python');
    try {
      return fs
        .readdirSync(base, { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => path.join(base, d.name, 'python.exe'))
        .filter((p) => fs.existsSync(p));
    } catch {
      return [];
    }
  }

  async status() {
    const python = await this.resolvePython();
    if (!python) {
      return {
        fridaInstalled: false,
        message: 'No se encontró Python en esta máquina. Instalalo y corré "pip install frida-tools".',
      };
    }

    try {
      const { stdout } = await execAsync(`"${python}" -c "import frida; print(frida.__version__)"`);
      const devices = await this.listDevices(python);
      return { fridaInstalled: true, version: stdout.trim(), devices };
    } catch {
      return {
        fridaInstalled: false,
        message:
          'Python está instalado pero falta el módulo frida. Instalalo con: pip install frida-tools (ver README).',
      };
    }
  }

  async listDevices(pythonPath?: string): Promise<string[]> {
    const python = pythonPath || (await this.resolvePython());
    if (!python) return [];
    try {
      const { stdout } = await execAsync(
        `"${python}" -c "import frida,json; print(json.dumps([{'id': d.id, 'name': d.name, 'type': d.type} for d in frida.enumerate_devices()]))"`,
      );
      const devices = JSON.parse(stdout.trim());
      // Solo nos interesan dispositivos reales (usb = emulador o físico), no los locales/remotos de frida.
      return devices.filter((d: any) => d.type === 'usb').map((d: any) => `${d.name} (${d.id})`);
    } catch {
      return [];
    }
  }

  /**
   * Corre el bypass de SSL pinning contra una app instalada en un dispositivo/emulador,
   * durante `durationSeconds` (por defecto 20s) y devuelve todo lo que el script imprimió
   * (confirmaciones de qué hooks se instalaron, o errores si la app no usa esa técnica).
   *
   * Mientras corre, hay que USAR la app manualmente (o con Appium) para que dispare las
   * llamadas de red que querés interceptar con mitmproxy/Burp.
   */
  async runSslPinningBypass(packageName: string, durationSeconds = 20): Promise<{ output: string; error?: string }> {
    const python = await this.resolvePython();
    if (!python) {
      return { output: '', error: 'No se encontró Python en esta máquina.' };
    }
    const runnerPath = path.join(SCRIPTS_DIR, 'ssl_bypass_runner.py');
    const jsScriptPath = path.join(SCRIPTS_DIR, 'ssl-pinning-bypass.js');

    return new Promise((resolve) => {
      const proc = spawn(python, [runnerPath, packageName, String(durationSeconds), jsScriptPath]);
      let output = '';
      proc.stdout.on('data', (d) => (output += d.toString()));
      proc.stderr.on('data', (d) => (output += d.toString()));

      // Margen extra sobre la duración pedida, por si el arranque/attach tarda.
      const timer = setTimeout(() => proc.kill(), (durationSeconds + 15) * 1000);

      proc.on('close', () => {
        clearTimeout(timer);
        resolve({ output });
      });
      proc.on('error', (err) => {
        clearTimeout(timer);
        resolve({ output, error: err.message });
      });
    });
  }
}
