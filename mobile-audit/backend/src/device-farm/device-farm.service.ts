import { Injectable, Logger } from '@nestjs/common';
import { exec, execFile } from 'child_process';
import { promisify } from 'util';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import * as crypto from 'crypto';
import AdmZip = require('adm-zip');
import { ApkService } from '../apk/apk.service';

const execAsync = promisify(exec);
const execFileAsync = promisify(execFile);
const REGION = 'us-west-2'; // Device Farm solo existe en esta región de AWS.
const SCREENSHOTS_DIR = path.join(process.cwd(), 'uploads', 'device-farm-screenshots');

/**
 * Corre los mismos flujos de Maestro (los que graba/genera el módulo funcional) contra
 * dispositivos Android REALES en la nube de AWS Device Farm, en vez de tu emulador local.
 *
 * Maestro no es un framework "nativo" en Device Farm (no aparece en su lista de tipos de test
 * como Appium/Espresso/XCTest) — se corre vía "Custom Test Environment": subís un archivo de
 * test-spec (YAML con fases install/pre_test/test/post_test, cada una son comandos de shell
 * libres) que instala Java y Maestro en el dispositivo asignado y corre el flujo. El flujo en sí
 * viaja embebido dentro de ese test-spec (un heredoc), no hace falta subirlo aparte.
 *
 * Todo esto usa `execFile` con argv en array, NUNCA un string armado a mano por `exec`: ya nos
 * pasó varias veces en este proyecto (Perfetto, Maestro) que `exec` en Windows corre todo por
 * cmd.exe, que corrompe JSON con comillas y no entiende sintaxis de bash como `$(...)`.
 */
@Injectable()
export class DeviceFarmService {
  private readonly logger = new Logger(DeviceFarmService.name);
  private awsPathCache: string | null = null;

  constructor(private readonly apkService: ApkService) {
    if (!fs.existsSync(SCREENSHOTS_DIR)) fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
  }

  /** Baja el zip de "Customer Artifacts" de un dispositivo, saca la primera imagen de adentro
   * (buscamos "final.png", el que sacamos a propósito en el test-spec, o cualquier otro .png
   * como respaldo si el flujo usó su propio takeScreenshot), y la deja servible localmente. */
  private async extractScreenshotFromBundle(zipUrl: string): Promise<string | null> {
    const res = await fetch(zipUrl);
    if (!res.ok) return null;
    const buffer = Buffer.from(await res.arrayBuffer());
    const zip = new AdmZip(buffer);
    const entries = zip.getEntries().filter((e) => e.entryName.toLowerCase().endsWith('.png'));
    if (!entries.length) return null;
    const chosen = entries.find((e) => e.entryName.toLowerCase().includes('final')) || entries[0];
    const filename = `${crypto.randomUUID()}.png`;
    fs.writeFileSync(path.join(SCREENSHOTS_DIR, filename), chosen.getData());
    return `/device-farm/screenshot/${filename}`;
  }

  getScreenshotPath(filename: string): string | null {
    const safe = path.basename(filename);
    const fullPath = path.join(SCREENSHOTS_DIR, safe);
    return fs.existsSync(fullPath) ? fullPath : null;
  }

  private async resolveAws(): Promise<string | null> {
    if (this.awsPathCache) return this.awsPathCache;
    const candidates = [
      process.env.AWS_PATH,
      'aws',
      'C:\\Program Files\\Amazon\\AWSCLIV2\\aws.exe',
      '/usr/local/bin/aws',
    ].filter(Boolean) as string[];
    for (const candidate of candidates) {
      try {
        await execFileAsync(candidate, ['--version']);
        this.awsPathCache = candidate;
        return candidate;
      } catch {
        // siguiente candidato
      }
    }
    return null;
  }

  private async cli(aws: string, args: string[]): Promise<any> {
    const { stdout } = await execFileAsync(aws, [...args, '--region', REGION, '--output', 'json'], {
      maxBuffer: 1024 * 1024 * 20,
    });
    return stdout.trim() ? JSON.parse(stdout) : {};
  }

  async status() {
    const aws = await this.resolveAws();
    if (!aws) {
      return { available: false, message: 'No se encontró la AWS CLI. Instalala: winget install Amazon.AWSCLI' };
    }
    try {
      const { stdout } = await execFileAsync(aws, ['sts', 'get-caller-identity', '--output', 'json']);
      const identity = JSON.parse(stdout);
      return { available: true, account: identity.Account, arn: identity.Arn };
    } catch {
      return { available: false, message: 'AWS CLI instalada pero sin credenciales configuradas. Corré: aws configure' };
    }
  }

  /** Reusa el primer proyecto de Device Farm que encuentre, o crea "mobile-audit" si no hay ninguno. */
  private async ensureProject(aws: string): Promise<string> {
    const list = await this.cli(aws, ['devicefarm', 'list-projects']);
    if (list.projects?.length) return list.projects[0].arn;
    const created = await this.cli(aws, ['devicefarm', 'create-project', '--name', 'mobile-audit']);
    return created.project.arn;
  }

  // 4 modelos reales y distintos del catálogo de esta cuenta — el catálogo hoy solo tiene
  // Android 17 disponible (AWS va retirando versiones viejas de su flota con el tiempo), así
  // que la diversidad acá es de HARDWARE/pantalla, no de versión de sistema operativo.
  private readonly DEVICE_ARNS = [
    'arn:aws:devicefarm:us-west-2::device:82768D0E82984EB9B9C8CB599FAAB629', // Google Pixel 11 Pro XL
    'arn:aws:devicefarm:us-west-2::device:B581CB032FB243778741BAE3FFA901D1', // Google Pixel 10
    'arn:aws:devicefarm:us-west-2::device:C1302B64CEB7409787C701BE4856FEEB', // Google Pixel 6 Pro (Unlocked)
    'arn:aws:devicefarm:us-west-2::device:A571183F1FF74A798C9C5DA2AEC820D8', // Google Pixel 8a
  ];

  /** Crea (o reusa) un pool con exactamente los 4 dispositivos de arriba, para correr siempre
   * contra los mismos 4 modelos en vez de que AWS elija al azar. */
  private async ensureDevicePool(aws: string, projectArn: string): Promise<string> {
    const POOL_NAME = 'mobile-audit-4-dispositivos';
    const list = await this.cli(aws, ['devicefarm', 'list-device-pools', '--arn', projectArn, '--type', 'PRIVATE']);
    const existing = list.devicePools?.find((p: any) => p.name === POOL_NAME);
    if (existing) return existing.arn;
    const rules = JSON.stringify([{ attribute: 'ARN', operator: 'IN', value: JSON.stringify(this.DEVICE_ARNS) }]);
    const created = await this.cli(aws, [
      'devicefarm',
      'create-device-pool',
      '--project-arn',
      projectArn,
      '--name',
      POOL_NAME,
      '--rules',
      rules,
    ]);
    return created.devicePool.arn;
  }

  /** Sube un archivo a Device Farm: pide una URL prefirmada, hace PUT del contenido, y espera a que quede listo. */
  private async uploadFile(aws: string, projectArn: string, filePath: string, name: string, type: string): Promise<string> {
    const created = await this.cli(aws, ['devicefarm', 'create-upload', '--project-arn', projectArn, '--name', name, '--type', type]);
    const { arn, url } = created.upload;
    const buffer = fs.readFileSync(filePath);
    const res = await fetch(url, { method: 'PUT', body: buffer, headers: { 'Content-Type': 'application/octet-stream' } });
    if (!res.ok) throw new Error(`Fallo al subir ${name} a Device Farm: HTTP ${res.status}`);

    for (let i = 0; i < 30; i++) {
      const got = await this.cli(aws, ['devicefarm', 'get-upload', '--arn', arn]);
      const status = got.upload.status;
      if (status === 'SUCCEEDED') return arn;
      if (status === 'FAILED') throw new Error(`Device Farm rechazó ${name}: ${got.upload.message || 'sin detalle'}`);
      await new Promise((r) => setTimeout(r, 3000));
    }
    throw new Error(`Timeout esperando que Device Farm procese ${name}.`);
  }

  /**
   * Test-spec de "Custom Test Environment": instala Java+Maestro y corre el flujo embebido.
   * Escribimos el flow.yaml con un `echo` por línea (en vez de un heredoc multilínea) para no
   * pelear con la indentación de YAML anidado dentro de YAML — un heredoc ahí requiere que todo
   * quede alineado bajo el `|` del bloque, pero el propio flujo de Maestro trae un `---` que
   * SIEMPRE tiene que ir en la columna 0 para ser válido, así que no se puede indentar. Probado:
   * eso es justo lo que rechazaba AWS con "failed to read your yaml file".
   */
  private buildTestSpec(flowYaml: string): string {
    // Cada línea del comando shell va, ella misma, encomillada como UN string YAML (comillas
    // dobles): sin esto, cualquier línea con "algo: valor" (como "appId: com.tu.app" o
    // "- tapOn: \"Ingresar\"") se interpreta como un mapa YAML anidado, no como texto — probado
    // contra AWS real, rompía la mitad de las líneas silenciosamente.
    const echoLines = flowYaml
      .split('\n')
      .filter((l) => l.length > 0)
      .map((line, i) => {
        const shellEscaped = line.replace(/'/g, `'\\''`);
        const command = `echo '${shellEscaped}' ${i === 0 ? '>' : '>>'} flow.yaml`;
        const yamlEscaped = command.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
        return `      - "${yamlEscaped}"`;
      })
      .join('\n');
    return `version: 0.1
phases:
  install:
    commands:
      - curl -Ls "https://get.maestro.mobile.dev" | bash
      # El JDK que trae el host de Device Farm por default es muy viejo para Maestro 2.x (pide
      # Java 17+) — instalamos uno propio en vez de depender del que ya esté en el PATH.
      - curl -Ls -o jdk17.tar.gz "https://api.adoptium.net/v3/binary/latest/17/ga/linux/x64/jdk/hotspot/normal/eclipse"
      - mkdir -p $HOME/jdk17 && tar -xzf jdk17.tar.gz -C $HOME/jdk17 --strip-components=1
  pre_test:
    commands:
${echoLines}
  test:
    commands:
      - export JAVA_HOME="$HOME/jdk17" && export PATH="$JAVA_HOME/bin:$PATH:$HOME/.maestro/bin" && maestro test flow.yaml
  post_test:
    commands:
      # Maestro guarda sus propias capturas (takeScreenshot) en su carpeta de trabajo local, que
      # NO se archiva sola — hay que copiarlas a mano a $DEVICEFARM_LOG_DIR para que Device Farm
      # las suba como artifact recuperable. Sacamos además una captura final garantizada por las
      # dudas de que el flujo no haya usado takeScreenshot.
      - adb shell screencap -p /sdcard/df-final.png && adb pull /sdcard/df-final.png $DEVICEFARM_LOG_DIR/final.png
      - find . -maxdepth 3 -iname "*.png" -exec cp {} $DEVICEFARM_LOG_DIR/ \\; || true
artifacts:
  - $DEVICEFARM_LOG_DIR
`;
  }

  async run(apkId: string, flowYaml: string) {
    const st = await this.status();
    if (!st.available) return st;
    const aws = await this.resolveAws();
    const apk = this.apkService.get(apkId);

    const projectArn = await this.ensureProject(aws!);
    this.logger.log(`Device Farm: usando proyecto ${projectArn}`);

    const appArn = await this.uploadFile(aws!, projectArn, apk.filePath, 'mobile-audit-sample.apk', 'ANDROID_APP');
    this.logger.log(`Device Farm: APK subido ${appArn}`);

    const specPath = path.join(os.tmpdir(), `devicefarm-spec-${Date.now()}.yml`);
    fs.writeFileSync(specPath, this.buildTestSpec(flowYaml), 'utf-8');
    const specArn = await this.uploadFile(aws!, projectArn, specPath, 'maestro-test-spec.yml', 'APPIUM_NODE_TEST_SPEC');
    fs.unlink(specPath, () => {});
    this.logger.log(`Device Farm: test-spec subido ${specArn}`);

    // Aunque el entorno de test es 100% custom (el test-spec manda), Device Farm igual exige
    // un testPackageArn válido para el tipo APPIUM_NODE — probado: sin esto, ScheduleRun tira
    // NotFoundException. Subimos un paquete Appium Node mínimo de relleno; su contenido nunca
    // se ejecuta porque la fase "test" del test-spec la pisa por completo.
    const placeholderZip = path.join(os.tmpdir(), `devicefarm-placeholder-${Date.now()}.zip`);
    const zip = new AdmZip();
    zip.addFile('tests/package.json', Buffer.from('{"name":"placeholder","version":"1.0.0"}'));
    zip.writeZip(placeholderZip);
    const testPackageArn = await this.uploadFile(aws!, projectArn, placeholderZip, 'placeholder-test-package.zip', 'APPIUM_NODE_TEST_PACKAGE');
    fs.unlink(placeholderZip, () => {});
    this.logger.log(`Device Farm: paquete de relleno subido ${testPackageArn}`);

    const devicePoolArn = await this.ensureDevicePool(aws!, projectArn);
    this.logger.log(`Device Farm: usando pool de 4 dispositivos ${devicePoolArn}`);

    const runName = `mobile-audit-${Date.now()}`;
    const scheduled = await this.cli(aws!, [
      'devicefarm',
      'schedule-run',
      '--project-arn',
      projectArn,
      '--app-arn',
      appArn,
      '--device-pool-arn',
      devicePoolArn,
      '--test',
      `type=APPIUM_NODE,testPackageArn=${testPackageArn},testSpecArn=${specArn}`,
      '--name',
      runName,
    ]);
    const runArn = scheduled.run.arn;
    this.logger.log(`Device Farm: corrida agendada ${runArn}`);
    return { available: true, runArn, consoleUrl: this.consoleUrl(runArn) };
  }

  async getRun(runArn: string) {
    const aws = await this.resolveAws();
    if (!aws) return { available: false, message: 'No se encontró la AWS CLI.' };
    const got = await this.cli(aws, ['devicefarm', 'get-run', '--arn', runArn]);
    const run = got.run;
    return {
      available: true,
      status: run.status,
      result: run.result,
      counters: run.counters,
      consoleUrl: this.consoleUrl(runArn),
    };
  }

  /**
   * Detalle por dispositivo: uno por cada teléfono del pool, con su estado, minutos usados y la
   * captura de pantalla final (URL prefirmada de S3, lista para poner en un <img> directo).
   */
  async getRunDevices(runArn: string) {
    const aws = await this.resolveAws();
    if (!aws) return { available: false, message: 'No se encontró la AWS CLI.' };

    const jobsRes = await this.cli(aws, ['devicefarm', 'list-jobs', '--arn', runArn]);
    const jobs = jobsRes.jobs || [];

    const devices = await Promise.all(
      jobs.map(async (job: any) => {
        let screenshotUrl: string | null = null;
        try {
          const suites = await this.cli(aws, ['devicefarm', 'list-suites', '--arn', job.arn]);
          const testsSuite = suites.suites?.find((s: any) => s.name === 'Tests Suite');
          if (testsSuite) {
            const tests = await this.cli(aws, ['devicefarm', 'list-tests', '--arn', testsSuite.arn]);
            const test = tests.tests?.[0];
            if (test) {
              const artifacts = await this.cli(aws, ['devicefarm', 'list-artifacts', '--arn', test.arn, '--type', 'FILE']);
              // Lo que copiamos a $DEVICEFARM_LOG_DIR en el test-spec no llega como un PNG
              // suelto: Device Farm empaqueta toda esa carpeta en UN zip ("Customer Artifacts")
              // — hay que bajarlo y sacar la imagen de adentro.
              const bundle = artifacts.artifacts?.find((a: any) => a.name === 'Customer Artifacts' && a.extension === 'zip');
              if (bundle) screenshotUrl = await this.extractScreenshotFromBundle(bundle.url);
            }
          }
        } catch (err: any) {
          this.logger.warn(`No se pudo sacar la captura para ${job.device?.name}: ${err.message}`);
        }
        return {
          device: job.device?.name,
          os: job.device?.os,
          status: job.status,
          result: job.result,
          deviceMinutes: job.deviceMinutes?.total,
          screenshotUrl,
        };
      }),
    );

    return { available: true, devices };
  }

  private consoleUrl(runArn: string): string {
    // arn:aws:devicefarm:us-west-2:ACCOUNT:run:PROJECT_ID/RUN_ID
    const idPart = runArn.split(':run:')[1] || '';
    const [projectId, runId] = idPart.split('/');
    return `https://${REGION}.console.aws.amazon.com/devicefarm/home?region=${REGION}#/mobile/projects/${projectId}/runs/${runId}`;
  }
}
