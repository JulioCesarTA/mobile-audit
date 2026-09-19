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

  /** Captura la pantalla del dispositivo/emulador AHORA MISMO, para mostrar una "vista en vivo"
   * en la web refrescándola cada 1-2s (no hace falta streaming de video real para esto). */
  async liveScreenshot(): Promise<Buffer | null> {
    const adb = await this.resolveAdb();
    if (!adb) return null;
    try {
      const { stdout } = await execFileAsync(adb, ['exec-out', 'screencap', '-p'], {
        encoding: 'buffer',
        maxBuffer: 1024 * 1024 * 20,
      });
      return stdout as unknown as Buffer;
    } catch {
      return null;
    }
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
    const pantalla = await this.screenText(adb);
    const ai = await this.classify(flow, passed, pantalla);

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
      funcionalidad: ai.funcionalidad,
      resultado: ai.resultado,
    };
  }

  /** Texto visible en pantalla al terminar el flujo (para que Ollama sepa qué pasó, sin usar la imagen). */
  private async screenText(adb: string): Promise<string> {
    try {
      const { stdout } = await execAsync(`"${adb}" shell -tt uiautomator dump /dev/tty`, { maxBuffer: 1024 * 1024 * 10 });
      const texts = [...stdout.matchAll(/text="([^"]*)"/g)].map((m) => m[1]).filter(Boolean);
      return Array.from(new Set(texts)).join(' | ');
    } catch {
      return '';
    }
  }

  /**
   * Clasifica el flujo ya corrido con un modelo local de Ollama (http://localhost:11434) — solo
   * redacta lo que ya pasó, no decide qué tocar, así un modelo chico/local no puede romper el test.
   * Si Ollama no está instalado o no responde, cae a una descripción genérica en vez de fallar.
   */
  private async classify(flowYaml: string, passed: boolean, pantalla: string): Promise<{ funcionalidad: string; resultado: string }> {
    const prompt = `Este es un flujo de prueba de una app mobile (Maestro YAML):\n${flowYaml}\nResultado: ${passed ? 'se completó sin errores' : 'falló algún paso'}.\nTexto visible en pantalla al terminar: "${pantalla}".\nRespondé SOLO JSON en español: {"funcionalidad": "nombre corto de la funcionalidad probada", "resultado": "una frase describiendo qué pasó"}.`;
    try {
      const res = await fetch('http://localhost:11434/api/generate', {
        method: 'POST',
        body: JSON.stringify({ model: process.env.OLLAMA_MODEL || 'llama3.1:8b', format: 'json', stream: false, prompt }),
      });
      const data: any = await res.json();
      return JSON.parse(data.response);
    } catch {
      return { funcionalidad: 'Sin clasificar (Ollama no disponible)', resultado: pantalla || (passed ? 'Flujo completado.' : 'Flujo falló.') };
    }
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

  // --- Grabación: el usuario navega a mano en el emulador. En vez de mirar solo el texto en
  // pantalla (lo que permitía que la IA "viera" un botón como "Comprar" y alucinara que se usó
  // sin haberlo tocado), esto compara capturas consecutivas de la jerarquía de UI para inferir
  // qué tocó y qué escribió de verdad: si desaparece un botón, se infiere un tapOn; si cambia el
  // valor de un campo de texto, se infiere un inputText. Corta solo al detectar el tap de logout.
  private recordings = new Map<string, { actions: any[]; status: string; flows?: any; packageName?: string; stopRequested: boolean }>();

  private async screenNodesOnce(
    adb: string,
  ): Promise<{ text: string; className: string; password: boolean; clickable: boolean; bounds: [number, number, number, number] | null }[]> {
    try {
      const { stdout } = await execAsync(`"${adb}" shell -tt uiautomator dump /dev/tty`, { maxBuffer: 1024 * 1024 * 10 });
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

  /**
   * `uiautomator dump` a veces devuelve una lectura vieja o parcial si se lo llama muy seguido
   * (limitación conocida de la herramienta, no de este código). ANTES intentábamos "confirmar"
   * la lectura pidiendo el dump 2-3 veces seguidas rapidísimo y comparando — probado con logs
   * reales: eso mismo terminaba saturando uiautomator, provocando que devolviera vacío una y
   * otra vez durante varios segundos seguidos, perdiendo toda esa ventana de la grabación. Ahora
   * se pide UNA sola vez; el espaciado mínimo entre llamadas lo controla quien llama a esto
   * (`scheduleCheck`), no reintentos internos apretados.
   */
  private async screenNodes(
    adb: string,
  ): Promise<{ text: string; className: string; password: boolean; clickable: boolean; bounds: [number, number, number, number] | null }[]> {
    const nodes = await this.screenNodesOnce(adb);
    if (nodes.some((n) => /Button/.test(n.className))) return nodes;
    // Un solo reintento, con una pausa real (no apretada), si la primera lectura vino vacía.
    await new Promise((r) => setTimeout(r, 400));
    return this.screenNodesOnce(adb);
  }

  /**
   * `adb shell input tap` (útil para pruebas automatizadas) NO pasa por el dispositivo de touch
   * real — no sirve para ver qué tocó un humano de verdad. Un toque real con el mouse en el
   * emulador sí genera eventos crudos en /dev/input, legibles con `getevent`. Esto los escucha
   * en vivo y devuelve coordenadas de pantalla reales cada vez que se detecta un touch-down,
   * para saber CON CERTEZA qué botón se tocó (en vez de adivinar cuál de los botones viejos
   * desapareció, que falla apenas cambian dos o más botones a la vez, como pasa en cualquier
   * cambio de pantalla).
   */
  private startTouchCapture(adb: string, onActivity: () => void): { taps: { ts: number; x: number; y: number }[]; stop: () => void } {
    const taps: { ts: number; x: number; y: number }[] = [];
    let scaleX = 1;
    let scaleY = 1;
    let lastX = 0;
    let lastY = 0;
    let proc: ReturnType<typeof spawn> | null = null;

    (async () => {
      try {
        const { stdout: sizeOut } = await execAsync(`"${adb}" shell wm size`);
        const size = (sizeOut.match(/(\d+)x(\d+)/) || []).slice(1).map(Number);
        const { stdout: capsOut } = await execAsync(`"${adb}" shell getevent -lp`, { maxBuffer: 1024 * 1024 * 10 });
        const maxX = Number((capsOut.match(/ABS_MT_POSITION_X\s*:.*max (\d+)/) || [])[1]) || 32767;
        const maxY = Number((capsOut.match(/ABS_MT_POSITION_Y\s*:.*max (\d+)/) || [])[1]) || 32767;
        if (size.length === 2) {
          scaleX = size[0] / maxX;
          scaleY = size[1] / maxY;
        }
      } catch {
        // seguimos con la escala por default si no se pudo consultar
      }
      this.logger.log(`[touch-debug] escala calculada: scaleX=${scaleX} scaleY=${scaleY}`);

      proc = spawn(adb, ['shell', 'getevent', '-lt']);
      let buffer = '';
      proc.stdout?.on('data', (d) => {
        buffer += d.toString();
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        for (const line of lines) {
          const xMatch = line.match(/ABS_MT_POSITION_X\s+([0-9a-f]+)/i);
          const yMatch = line.match(/ABS_MT_POSITION_Y\s+([0-9a-f]+)/i);
          if (xMatch) lastX = parseInt(xMatch[1], 16);
          if (yMatch) lastY = parseInt(yMatch[1], 16);
          const trackingId = line.match(/ABS_MT_TRACKING_ID\s+([0-9a-f]+)/i);
          if (trackingId && trackingId[1].toLowerCase() !== 'ffffffff') {
            const x = Math.round(lastX * scaleX);
            const y = Math.round(lastY * scaleY);
            taps.push({ ts: Date.now(), x, y });
            if (taps.length > 50) taps.shift();
            this.logger.log(`[touch-debug] touch-down real detectado: raw=(${lastX},${lastY}) escalado=(${x},${y})`);
            onActivity();
          }
        }
      });
      proc.on('error', () => {});
    })();

    return {
      taps,
      stop: () => proc?.kill(),
    };
  }

  async startRecording(apkId: string) {
    const adb = await this.resolveAdb();
    if (!adb) return { available: false, message: 'No se encontró adb.' };
    const apk = this.apkService.get(apkId);
    const packageName = apk.manifest?.package;
    if (!packageName) return { available: true, error: 'No se pudo determinar el nombre de paquete del APK.' };

    // Si la pantalla del emulador se duerme por inactividad mientras el usuario piensa qué
    // tocar, el grabador se queda ciego (no hay nada que leer). `stayon` la mantiene despierta
    // mientras dure la grabación, sea cual sea el timeout configurado en el dispositivo.
    await execAsync(`"${adb}" shell input keyevent KEYCODE_WAKEUP`).catch(() => {});
    await execAsync(`"${adb}" shell svc power stayon true`).catch(() => {});
    await execAsync(`"${adb}" install -r "${apk.filePath}"`, { maxBuffer: 1024 * 1024 * 20 });
    await execAsync(`"${adb}" shell monkey -p ${packageName} -c android.intent.category.LAUNCHER 1`).catch(() => {});
    await new Promise((r) => setTimeout(r, 2000));

    const id = crypto.randomUUID();
    const rec = { actions: [] as any[], status: 'recording' as string, flows: undefined as any, packageName, stopRequested: false };
    this.recordings.set(id, rec);

    // Cada toque real dispara `scheduleCheck` (más abajo) para revisar la pantalla casi al
    // instante, en vez de esperar el próximo tick de un timer fijo — así una escritura + tap
    // rápidos ya no pueden pasar completos entre dos revisiones sin que los veamos.
    const touch = this.startTouchCapture(adb, () => scheduleCheck(400));
    const baseline = await this.screenNodes(adb);
    let lastNodes = baseline;
    let lastButtons = baseline.filter((n) => /Button/.test(n.className)).map((n) => n.text);
    let lastEdits = baseline.filter((n) => /EditText/.test(n.className));
    let screenHints = lastEdits.map((n) => n.text);

    // Marca cuándo fue la última lectura procesada — para resolver un tap solo miramos toques
    // OCURRIDOS DESDE ENTONCES, nunca uno posterior (que ya sería de la pantalla nueva, no el
    // que causó la transición que estamos intentando explicar).
    let lastReadAt = Date.now();

    /** Busca, entre los toques reales capturados desde la última lectura, uno que caiga dentro
     * de un BOTÓN (nunca un campo de texto — tocar un campo para escribir no es "tocar para
     * navegar", aunque Android también lo marque como clickable="true") de la pantalla ANTERIOR
     * — así sabemos con certeza cuál se tocó en vez de adivinar cuál de los botones desapareció. */
    const resolveTappedByCoords = (): string | null => {
      const candidates = new Set(lastNodes.filter((n) => /Button/.test(n.className)).map((n) => n.text));
      const recent = touch.taps.filter((t) => t.ts >= lastReadAt - 300);
      for (let i = recent.length - 1; i >= 0; i--) {
        const { x, y } = recent[i];
        const hit = lastNodes
          .filter((n) => /Button/.test(n.className) && n.bounds && x >= n.bounds[0] && x <= n.bounds[2] && y >= n.bounds[1] && y <= n.bounds[3])
          .sort((a, b) => (a.bounds![2] - a.bounds![0]) * (a.bounds![3] - a.bounds![1]) - (b.bounds![2] - b.bounds![0]) * (b.bounds![3] - b.bounds![1]))[0];
        this.logger.log(`[touch-debug] resolviendo tap (${x},${y}) contra botones ${JSON.stringify([...candidates])} -> ${hit ? `"${hit.text}"` : 'NINGUNO'}`);
        if (hit) return hit.text;
      }
      return null;
    };

    const startedAt = Date.now();
    let running = false;
    let pendingTimer: ReturnType<typeof setTimeout> | null = null;
    // En vez de un timer fijo (que dejaba huecos donde un usuario rápido escribía y tocaba
    // "Ingresar" antes de la próxima revisión, perdiendo esos pasos para siempre), esto agenda
    // una revisión pronto cada vez que hay actividad real, con un `running` como mutex para que
    // nunca corran dos revisiones en paralelo sobre el mismo dispositivo (eso corrompía las
    // lecturas de `uiautomator dump`, ver comentario histórico en `screenNodes`).
    // OJO: esto es un THROTTLE, no un debounce — si reiniciáramos el timer en cada toque
    // (como hacía antes), alguien escribiendo sin pausas nunca dispararía ninguna revisión
    // hasta detenerse del todo, y para entonces ya estaba en la pantalla siguiente: el campo
    // que llenó quedaba completamente sin registrar. Dejando el timer ya agendado intacto, en
    // cambio, se revisa cada ~400ms durante una tanda continua de actividad, no solo al final.
    // Piso real entre intentos de dump: probado con logs reales que llamar a `uiautomator dump`
    // más seguido que esto lo satura y empieza a devolver vacío en cadena durante varios
    // segundos — perdiendo justo la ventana que queríamos capturar mejor. 700ms es el balance
    // que encontramos entre "reactivo" y "no lo rompe".
    const MIN_GAP_MS = 700;
    let lastAttemptAt = 0;
    const scheduleCheck = (delayMs: number) => {
      if (pendingTimer) return;
      const wait = Math.max(delayMs, MIN_GAP_MS - (Date.now() - lastAttemptAt));
      pendingTimer = setTimeout(runTick, wait);
    };

    const runTick = async () => {
      pendingTimer = null;
      if (rec.status !== 'recording') return;
      if (running) {
        scheduleCheck(200);
        return;
      }
      running = true;
      lastAttemptAt = Date.now();
      try {
        await tickOnce();
      } catch (err: any) {
        // Si CUALQUIER cosa de acá explota sin que lo hayamos previsto, preferimos terminar la
        // grabación con al menos el YAML de lo capturado hasta ahora, en vez de dejar el estado
        // colgado en "recording"/"processing" para siempre sin ningún aviso en el frontend.
        this.logger.error(`Grabación ${id}: error inesperado, cerrando con lo capturado hasta ahora — ${err?.message}`);
        touch.stop();
        rec.status = 'processing';
        rec.flows = { fullYaml: this.actionsToYaml(packageName!, rec.actions), flows: [{ nombre: 'Grabación cortada por un error interno', resumen: String(err?.message || err) }] };
        rec.status = 'done';
      } finally {
        running = false;
      }
    };

    const tickOnce = async () => {
      const nodes = await this.screenNodes(adb);
      // Además de reaccionar a cada toque real, seguimos con un latido de fondo (2.5s) por si
      // algo cambia sin generar un touch-down que podamos ver (poco común, pero es la red de
      // seguridad para no depender 100% del detector de toques).
      if (rec.status === 'recording') scheduleCheck(2500);
      if (!nodes.length) {
        this.logger.warn('[touch-debug] dump vacío/fallido este intento, se descarta y se reintenta en el próximo latido');
        return;
      }
      const buttons = nodes.filter((n) => /Button/.test(n.className)).map((n) => n.text);
      const edits = nodes.filter((n) => /EditText/.test(n.className));
      this.logger.log(
        `[touch-debug] tick: buttons=${JSON.stringify(buttons)} edits=${JSON.stringify(edits.map((e) => e.text))} clickables=${JSON.stringify(nodes.filter((n) => n.clickable).map((n) => ({ text: n.text, bounds: n.bounds })))}`,
      );

      if (buttons.join('|') !== lastButtons.join('|')) {
        // Preferimos la coordenada real del toque (siempre correcta); si no hay señal de touch
        // disponible (por ejemplo, se navegó con taps sintéticos de `adb shell input`, que no
        // generan eventos de touch reales), caemos al heurístico viejo como mejor esfuerzo — pero
        // ese heurístico solo es CONFIABLE cuando desapareció un único botón candidato; si
        // desaparecieron varios a la vez (cualquier cambio de pantalla completo), es una
        // adivinanza, y una adivinanza nunca debería poder disparar el corte de "hizo logout"
        // (probado: adivinaba "Cerrar sesión" en medio de la navegación real y cortaba la
        // grabación mucho antes de tiempo).
        const viaCoords = resolveTappedByCoords();
        const missing = lastButtons.filter((b) => !buttons.includes(b));
        // Si no hay coordenada real Y desaparece más de un botón a la vez, no hay forma de saber
        // cuál se tocó — antes metíamos una adivinanza (missing[0]) igual, y eso terminaba
        // escribiendo un `tapOn` a un botón que en realidad nunca se tocó, ensuciando el YAML
        // final con un paso falso. Mejor un hueco visible que un paso inventado.
        if (viaCoords) {
          rec.actions.push({ type: 'tap', text: viaCoords, confident: true });
        } else if (missing.length === 1) {
          rec.actions.push({ type: 'tap', text: missing[0], confident: true });
        } else if (missing.length > 1) {
          rec.actions.push({ type: 'tap', text: null, confident: false, candidates: missing });
        }
        screenHints = edits.map((n) => n.text);
      } else {
        edits.forEach((n, i) => {
          const val = n.text;
          if (val && val !== lastEdits[i]?.text && val !== screenHints[i]) {
            // Android oculta el texto real de los campos de contraseña (por diseño, no se
            // puede leer desde la jerarquía de UI) — dejamos un placeholder explícito en vez
            // de grabar los puntos enmascarados, que romperían el YAML si se corre tal cual.
            const value = n.password ? '<completar contraseña>' : val;
            const field = screenHints[i] || `campo ${i + 1}`;
            // Si un humano escribe letra por letra, cada poll puede ver un valor parcial
            // ("p", "pe", "ped"...): en vez de grabar una acción por tecla, actualizamos la
            // última acción de este mismo campo con el valor más reciente.
            const last = rec.actions[rec.actions.length - 1];
            if (last?.type === 'input' && last.field === field) last.value = value;
            else rec.actions.push({ type: 'input', field, value });
          }
        });
      }
      lastNodes = nodes;
      lastButtons = buttons;
      lastEdits = edits;
      lastReadAt = Date.now();

      const loggedOut = rec.actions.some((a) => a.type === 'tap' && a.confident !== false && /cerrar sesi[oó]n|logout|salir/i.test(a.text));
      const timedOut = Date.now() - startedAt > 5 * 60 * 1000;
      if (loggedOut || timedOut || rec.stopRequested) {
        if (pendingTimer) clearTimeout(pendingTimer);
        touch.stop();
        await execAsync(`"${adb}" shell svc power stayon false`).catch(() => {});
        rec.status = 'processing';
        rec.flows = await this.segmentFlows(packageName, rec.actions);
        rec.status = 'done';
      }
    };
    scheduleCheck(400);

    return { available: true, recordingId: id, packageName };
  }

  getRecording(id: string) {
    const rec = this.recordings.get(id);
    if (!rec) return { available: false, message: 'No existe esa grabación.' };
    return { available: true, status: rec.status, steps: rec.actions.length, flows: rec.flows?.flows, fullYaml: rec.flows?.fullYaml };
  }

  /** Corte manual: para cuando el usuario ya terminó y no hubo (o no se confía en) un tap de
   * logout detectado solo. El próximo tick del loop de grabación ve `stopRequested` y cierra. */
  stopRecording(id: string) {
    const rec = this.recordings.get(id);
    if (!rec) return { available: false, message: 'No existe esa grabación.' };
    rec.stopRequested = true;
    return { available: true };
  }

  /**
   * Arma un YAML de Maestro válido a partir de una lista de acciones reales (nunca inventadas).
   * `resetState`: solo el YAML completo y el primer flujo arrancan limpios (`clearState: true`)
   * — los demás fragmentos (crear producto, comprar...) asumen que ya estás logueado como
   * quedaste al final del flujo anterior; si les pusiéramos clearState también, al correrlos
   * solos te mandarían de nuevo al login y fallarían por no encontrar sus botones.
   */
  private actionsToYaml(appId: string, actions: any[], resetState = true): string {
    const lines = resetState ? [`appId: ${appId}`, '---', '- launchApp:', '    clearState: true'] : [`appId: ${appId}`, '---', '- launchApp'];
    for (const a of actions) {
      if (a.type === 'tap' && a.text) lines.push(`- tapOn: "${a.text}"`);
      else if (a.type === 'tap' && !a.text) {
        // No pudimos saber con certeza cuál de estos botones se tocó (desaparecieron varios a
        // la vez y no hubo coordenada real de touch) — dejamos la duda escrita en vez de
        // inventar un tapOn a un botón que quizás nunca se tocó.
        lines.push(`# TODO: acá se tocó uno de estos, no se pudo determinar cuál: ${(a.candidates || []).join(', ')}`);
      } else if (a.type === 'input') {
        lines.push(`- tapOn: "${a.field}"`);
        lines.push(`- inputText: "${a.value}"`);
      }
    }
    return lines.join('\n') + '\n';
  }

  /**
   * Agrupa las acciones reales (no texto de pantalla) en flujos de negocio con Ollama, y arma el
   * YAML de cada flujo con código propio (no con la IA) para garantizar que sea válido y fiel a
   * lo que realmente se tocó. Si Ollama falla, devuelve todo como un único flujo sin clasificar
   * en vez de perder la grabación.
   */
  private async segmentFlows(appId: string, actions: any[]): Promise<any> {
    // Ojo con esto: devolver un array vacío acá (en vez del objeto {fullYaml, flows} de siempre)
    // hacía que el frontend no mostrara NADA ni ningún error — el botón simplemente volvía a su
    // estado inicial en silencio. Si no se capturó ninguna acción, igual devolvemos la forma
    // correcta, con un aviso explícito en vez de quedarnos callados.
    if (!actions.length) {
      return {
        fullYaml: this.actionsToYaml(appId, actions),
        flows: [{ nombre: 'Sin acciones detectadas', resumen: 'No se registró ningún toque ni texto escrito durante la grabación.' }],
      };
    }
    const describe = (a: any) =>
      a.type === 'tap'
        ? a.text
          ? `tocó "${a.text}"`
          : `tocó algo indeterminado (uno de: ${(a.candidates || []).join(', ')})`
        : `escribió "${a.value}" en el campo "${a.field}"`;
    const lineas = actions.map(describe);
    const numeradas = lineas.map((l, i) => `${i + 1}. ${l}`).join('\n');
    // Le pedimos que copie el texto exacto de la primera y última acción de cada flujo, no que
    // cuente números de índice: un modelo chico local cuenta mal en listas largas (probado:
    // devolvía rangos vacíos o desplazados), pero copiar texto literal lo hace bien. Con el
    // texto exacto buscamos el índice real nosotros mismos, sin depender de que cuente bien.
    const prompt = `Esta es la secuencia real de acciones (toques y textos escritos) que un usuario hizo navegando una app mobile de e-commerce, en orden:\n${numeradas}\nAgrupalas en flujos de negocio de principio a fin (ej: iniciar sesión, crear usuario, crear producto, comprar producto). Para cada flujo, copiá TEXTUAL (palabra por palabra, tal cual aparece arriba) la primera y la última acción que le pertenecen. No inventes acciones que no estén en la lista. Respondé SOLO JSON en español: {"flows": [{"nombre": "...", "resumen": "...", "primera_accion": "copia textual", "ultima_accion": "copia textual"}]}.`;
    let flows: any[];
    try {
      // Esta tarea (copiar texto exacto de una lista larga) le sale mal a modelos chicos como
      // llama3.2:3b (probado: devolvía literalmente el placeholder "copia textual" del prompt
      // en vez de copiar de verdad) — acá usamos siempre el modelo grande sin importar
      // OLLAMA_MODEL, total esto corre una sola vez al final de la grabación, no en cada click.
      const res = await fetch('http://localhost:11434/api/generate', {
        method: 'POST',
        body: JSON.stringify({ model: process.env.OLLAMA_SEGMENT_MODEL || 'llama3.1:8b', format: 'json', stream: false, prompt }),
      });
      const data: any = await res.json();
      flows = JSON.parse(data.response).flows;
    } catch {
      flows = [];
    }

    const fullYaml = this.actionsToYaml(appId, actions);
    if (!flows.length) {
      return { fullYaml, flows: [{ nombre: 'Sesión completa (sin clasificar, Ollama no disponible)', resumen: 'Todas las acciones grabadas, en orden.' }] };
    }

    // Comparamos ignorando comillas: el modelo a veces copia el texto sin las comillas que nuestra
    // lista sí tiene (`tocó "Crear cuenta"` vs `tocó Crear cuenta`), que si no rompía el match.
    const norm = (s: string) => s.replace(/"/g, '').trim();
    const findIndex = (needle: string) => lineas.findIndex((l) => norm(l) === norm(needle) || norm(l).includes(norm(needle)) || norm(needle).includes(norm(l)));
    const named = flows.map((f, i) => {
      const desdeIdx = findIndex(f.primera_accion || '');
      const hastaIdx = findIndex(f.ultima_accion || '');
      // Si no pudimos ubicar el texto en la lista real (el modelo lo parafraseó en vez de
      // copiarlo), no inventamos un rango: mejor mostrar el nombre/resumen sin YAML partido
      // que un YAML incompleto o de otro flujo.
      if (desdeIdx === -1 || hastaIdx === -1 || hastaIdx < desdeIdx) {
        return { nombre: f.nombre, resumen: f.resumen, yaml: null };
      }
      // Solo el primer flujo arranca de una app recién instalada/deslogueada; los siguientes
      // continúan desde donde dejó el anterior (ya logueado), así que no les reseteamos el estado.
      return { nombre: f.nombre, resumen: f.resumen, yaml: this.actionsToYaml(appId, actions.slice(desdeIdx, hastaIdx + 1), i === 0) };
    });
    return { fullYaml, flows: named };
  }
}
