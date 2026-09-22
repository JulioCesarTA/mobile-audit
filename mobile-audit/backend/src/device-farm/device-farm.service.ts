import { Injectable, Logger } from '@nestjs/common';
import { execFile } from 'child_process';
import { promisify } from 'util';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import * as crypto from 'crypto';
import AdmZip = require('adm-zip');
import { ApkService } from '../apk/apk.service';

const execFileAsync = promisify(execFile);
const REGION = 'us-west-2';
const SCREENSHOTS_DIR = path.join(process.cwd(), 'uploads', 'device-farm-screenshots');
@Injectable()
export class DeviceFarmService {
  private readonly logger = new Logger(DeviceFarmService.name);
  private awsPathCache: string | null = null;

  constructor(private readonly apkService: ApkService) {
    if (!fs.existsSync(SCREENSHOTS_DIR)) fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
  }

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

  private async ensureProject(aws: string): Promise<string> {
    const list = await this.cli(aws, ['devicefarm', 'list-projects']);
    if (list.projects?.length) return list.projects[0].arn;
    const created = await this.cli(aws, ['devicefarm', 'create-project', '--name', 'mobile-audit']);
    return created.project.arn;
  }

  private readonly TIER_DEVICES: { tier: 'alta' | 'media' | 'baja'; arn: string }[] = [
    { tier: 'alta', arn: 'arn:aws:devicefarm:us-west-2::device:82768D0E82984EB9B9C8CB599FAAB629' },
    { tier: 'media', arn: 'arn:aws:devicefarm:us-west-2::device:A571183F1FF74A798C9C5DA2AEC820D8' },
    { tier: 'baja', arn: 'arn:aws:devicefarm:us-west-2::device:C1302B64CEB7409787C701BE4856FEEB' },
  ];

  async listDevices() {
    const st = await this.status();
    if (!st.available) return st;
    const aws = await this.resolveAws();
    const result = await this.cli(aws!, ['devicefarm', 'list-devices']);
    const devices = (result.devices || [])
      .filter((d: any) => d.platform === 'ANDROID')
      .map((d: any) => ({
        arn: d.arn,
        name: d.name,
        manufacturer: d.manufacturer,
        model: d.model,
        formFactor: d.formFactor,
        os: d.os,
        availability: d.availability,
      }));
    return { available: true, devices };
  }

  // Junta los ARN elegidos por el usuario en un pool privado, reutilizándolo si ya
  // se armó ese mismo grupo de dispositivos antes (el nombre es determinístico según
  // los ARN, así no se acumulan pools nuevos en cada corrida con la misma selección).
  private async ensureDevicePool(aws: string, projectArn: string, deviceArns: string[]): Promise<string> {
    const sorted = [...deviceArns].sort();
    const hash = crypto.createHash('sha1').update(sorted.join(',')).digest('hex').slice(0, 12);
    const poolName = `mobile-audit-${hash}`;
    const list = await this.cli(aws, ['devicefarm', 'list-device-pools', '--arn', projectArn, '--type', 'PRIVATE']);
    const existing = list.devicePools?.find((p: any) => p.name === poolName);
    if (existing) return existing.arn;
    const rules = JSON.stringify([{ attribute: 'ARN', operator: 'IN', value: JSON.stringify(sorted) }]);
    const created = await this.cli(aws, [
      'devicefarm',
      'create-device-pool',
      '--project-arn',
      projectArn,
      '--name',
      poolName,
      '--rules',
      rules,
    ]);
    return created.devicePool.arn;
  }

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

  private buildTestSpec(flowYaml: string): string {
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
      - adb shell screencap -p /sdcard/df-final.png && adb pull /sdcard/df-final.png $DEVICEFARM_LOG_DIR/final.png
      - find . -maxdepth 3 -iname "*.png" -exec cp {} $DEVICEFARM_LOG_DIR/ \\; || true
artifacts:
  - $DEVICEFARM_LOG_DIR
`;
  }

  async run(apkId: string, flowYaml: string, deviceArns?: string[]) {
    const st = await this.status();
    if (!st.available) return st;
    const elegidos = deviceArns?.length ? deviceArns : this.TIER_DEVICES.map((d) => d.arn);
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

    const placeholderZip = path.join(os.tmpdir(), `devicefarm-placeholder-${Date.now()}.zip`);
    const zip = new AdmZip();
    zip.addFile('tests/package.json', Buffer.from('{"name":"placeholder","version":"1.0.0"}'));
    zip.writeZip(placeholderZip);
    const testPackageArn = await this.uploadFile(aws!, projectArn, placeholderZip, 'placeholder-test-package.zip', 'APPIUM_NODE_TEST_PACKAGE');
    fs.unlink(placeholderZip, () => {});
    this.logger.log(`Device Farm: paquete de relleno subido ${testPackageArn}`);

    const devicePoolArn = await this.ensureDevicePool(aws!, projectArn, elegidos);
    this.logger.log(`Device Farm: usando pool de ${elegidos.length} dispositivo(s) elegidos ${devicePoolArn}`);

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
              const bundle = artifacts.artifacts?.find((a: any) => a.name === 'Customer Artifacts' && a.extension === 'zip');
              if (bundle) screenshotUrl = await this.extractScreenshotFromBundle(bundle.url);
            }
          }
        } catch (err: any) {
          this.logger.warn(`No se pudo sacar la captura para ${job.device?.name}: ${err.message}`);
        }
        const tier = this.TIER_DEVICES.find((d) => d.arn === job.device?.arn)?.tier || null;
        return {
          device: job.device?.name,
          tier,
          os: job.device?.os,
          status: job.status,
          result: job.result,
          deviceMinutes: job.deviceMinutes?.total,
          screenshotUrl,
        };
      }),
    );

    const tierOrder = { alta: 0, media: 1, baja: 2 } as const;
    devices.sort((a, b) => (tierOrder[a.tier as keyof typeof tierOrder] ?? 9) - (tierOrder[b.tier as keyof typeof tierOrder] ?? 9));

    return { available: true, devices };
  }

  private consoleUrl(runArn: string): string {
    const idPart = runArn.split(':run:')[1] || '';
    const [projectId, runId] = idPart.split('/');
    return `https://${REGION}.console.aws.amazon.com/devicefarm/home?region=${REGION}#/mobile/projects/${projectId}/runs/${runId}`;
  }
}
