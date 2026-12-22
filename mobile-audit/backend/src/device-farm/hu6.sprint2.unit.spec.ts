// HU6 - Evaluar la portabilidad en dispositivos reales de AWS Device Farm (Sprint 2)
jest.mock('child_process', () => require('../../test/adb-falso').childProcessFalso);
import AdmZip = require('adm-zip');
import { createHash } from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { comandos, reiniciar, responder } from '../../test/adb-falso';
import { DeviceFarmController } from './device-farm.controller';
import { DeviceFarmService } from './device-farm.service';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'hu6-'));
const APK_PATH = path.join(TMP, 'tienda.apk');
fs.writeFileSync(APK_PATH, 'apk');
const PROYECTO = 'arn:aws:devicefarm:us-west-2:012345678901:project:p-1';
const RUN = 'arn:aws:devicefarm:us-west-2:012345678901:run:p-1/r-9';
const ALTA = 'arn:aws:devicefarm:us-west-2::device:82768D0E82984EB9B9C8CB599FAAB629';
const fetchOriginal = global.fetch;

function servicio() {
  return new DeviceFarmService({ get: jest.fn(() => ({ id: 'apk-1', filePath: APK_PATH })) } as any);
}

function awsConCuenta() {
  responder(/--version$/, 'aws-cli/2.44.5');
  responder(/sts get-caller-identity/, '{"Account":"012345678901","Arn":"arn:aws:iam::012345678901:user/qa"}');
}

function awsParaCorrer() {
  awsConCuenta();
  responder(/list-projects/, JSON.stringify({ projects: [{ arn: PROYECTO }] }));
  let n = 0;
  responder(/create-upload/, () => JSON.stringify({ upload: { arn: `upload-${++n}`, url: `https://s3.aws/u${n}` } }));
  responder(/get-upload/, JSON.stringify({ upload: { status: 'SUCCEEDED' } }));
  responder(/list-device-pools/, JSON.stringify({ devicePools: [{ name: 'mobile-audit-de-otra-seleccion', arn: 'pool-otro' }] }));
  responder(/create-device-pool/, JSON.stringify({ devicePool: { arn: 'pool-nuevo' } }));
  responder(/schedule-run/, JSON.stringify({ run: { arn: RUN } }));
}

beforeEach(() => {
  reiniciar();
  global.fetch = jest.fn(async () => ({ ok: true, status: 200 })) as any;
});
afterAll(() => {
  global.fetch = fetchOriginal;
  fs.rmSync(TMP, { recursive: true, force: true });
});

describe('HU6 - Portabilidad en AWS Device Farm', () => {
  it('PU-HU6-01 sin la AWS CLI instalada lo informa y explica cómo instalarla', async () => {
    responder(/--version$/, new Error('no existe'));
    expect(await servicio().status()).toEqual({ available: false, message: 'No se encontró la AWS CLI. Instalala: winget install Amazon.AWSCLI' });
  });

  it('PU-HU6-02 con la CLI pero sin credenciales pide correr aws configure', async () => {
    responder(/--version$/, 'aws-cli/2.44.5');
    responder(/sts get-caller-identity/, new Error('Unable to locate credentials'));
    const st: any = await servicio().status();
    expect(st.available).toBe(false);
    expect(st.message).toContain('aws configure');
  });

  it('PU-HU6-03 con credenciales informa la cuenta de AWS conectada', async () => {
    awsConCuenta();
    expect(await servicio().status()).toEqual({ available: true, account: '012345678901', arn: 'arn:aws:iam::012345678901:user/qa' });
  });

  it('PU-HU6-04 lista solo los dispositivos Android de Device Farm', async () => {
    awsConCuenta();
    responder(/list-devices/, JSON.stringify({
      devices: [
        { arn: 'a1', name: 'Google Pixel 8a', platform: 'ANDROID', manufacturer: 'Google', model: 'Pixel 8a', formFactor: 'PHONE', os: '14', availability: 'HIGHLY_AVAILABLE' },
        { arn: 'i1', name: 'Apple iPhone 15', platform: 'IOS' },
      ],
    }));
    const r: any = await servicio().listDevices();
    expect(r.devices.map((d: any) => d.name)).toEqual(['Google Pixel 8a']);
    expect(comandos.some((c) => c.includes('--region us-west-2'))).toBe(true);
  });

  it('PU-HU6-05 sin AWS disponible no agenda ninguna corrida', async () => {
    responder(/--version$/, new Error('no existe'));
    const r: any = await servicio().run('apk-1', 'appId: x');
    expect(r.available).toBe(false);
    expect(comandos.some((c) => c.includes('schedule-run'))).toBe(false);
  });

  it('PU-HU6-06 agenda la corrida: sube APK, test-spec y paquete, arma el pool y devuelve el enlace a la consola', async () => {
    awsParaCorrer();
    const r: any = await servicio().run('apk-1', 'appId: bo.condominio.tienda\n---\n- launchApp', [ALTA]);
    expect(r).toEqual({
      available: true,
      runArn: RUN,
      consoleUrl: 'https://us-west-2.console.aws.amazon.com/devicefarm/home?region=us-west-2#/mobile/projects/p-1/runs/r-9',
    });
    const tipos = comandos.filter((c) => c.includes('create-upload')).map((c) => c.match(/--type (\S+)/)![1]);
    expect(tipos).toEqual(['ANDROID_APP', 'APPIUM_NODE_TEST_SPEC', 'APPIUM_NODE_TEST_PACKAGE']);
    expect((global.fetch as jest.Mock).mock.calls.every((c: any[]) => c[1].method === 'PUT')).toBe(true);
  });

  it('PU-HU6-07 si no se eligen dispositivos usa los tres de referencia (gama alta, media y baja)', async () => {
    awsParaCorrer();
    await servicio().run('apk-1', 'appId: x');
    const reglas = comandos.find((c) => c.includes('create-device-pool'))!;
    expect((reglas.match(/device:[0-9A-F]{32}/g) || []).length).toBe(3);
  });

  it('PU-HU6-08 reutiliza el pool si ya se armó antes con los mismos dispositivos', async () => {
    awsParaCorrer();
    const s = servicio();
    const hash = createHash('sha1').update(ALTA).digest('hex').slice(0, 12);
    responder(/list-device-pools/, JSON.stringify({ devicePools: [{ name: `mobile-audit-${hash}`, arn: 'pool-existente' }] }));
    const arn = await (s as any).ensureDevicePool('aws', PROYECTO, [ALTA]);
    expect(arn).toBe('pool-existente');
    expect(comandos.some((c) => c.includes('create-device-pool'))).toBe(false);
  });

  it('PU-HU6-09 si Device Farm rechaza el APK corta con el motivo', async () => {
    awsParaCorrer();
    responder(/get-upload/, JSON.stringify({ upload: { status: 'FAILED', message: 'APK sin firma' } }));
    await expect(servicio().run('apk-1', 'appId: x', [ALTA])).rejects.toThrow('Device Farm rechazó mobile-audit-sample.apk: APK sin firma');
  });

  it('PU-HU6-10 si la subida HTTP falla lo informa con el código', async () => {
    awsParaCorrer();
    global.fetch = jest.fn(async () => ({ ok: false, status: 403 })) as any;
    await expect(servicio().run('apk-1', 'appId: x', [ALTA])).rejects.toThrow('HTTP 403');
  });

  it('PU-HU6-11 el test-spec escribe el flujo YAML línea por línea y escapa las comillas simples', () => {
    const spec: string = (servicio() as any).buildTestSpec("appId: x\n---\n- tapOn: 'Pagar'");
    expect(spec).toContain(`echo 'appId: x' > flow.yaml`);
    expect(spec).toContain(`echo '---' >> flow.yaml`);
    expect(spec).toContain(`'\\\\''Pagar'\\\\''`);
    expect(spec).toContain('maestro test flow.yaml');
  });

  it('PU-HU6-12 consulta el estado de la corrida', async () => {
    awsConCuenta();
    responder(/get-run/, JSON.stringify({ run: { status: 'RUNNING', result: 'PENDING', counters: { total: 3 } } }));
    const r: any = await servicio().getRun(RUN);
    expect([r.status, r.result, r.counters.total]).toEqual(['RUNNING', 'PENDING', 3]);
  });

  it('PU-HU6-13 al terminar devuelve cada dispositivo con su gama, resultado, minutos y captura', async () => {
    awsConCuenta();
    const zip = new AdmZip();
    zip.addFile('logs/final.png', Buffer.from([0x89, 0x50]));
    responder(/list-jobs/, JSON.stringify({
      jobs: [
        { arn: 'job-b', device: { name: 'Moto G04', arn: 'arn:aws:devicefarm:us-west-2::device:C1302B64CEB7409787C701BE4856FEEB', os: '14' }, status: 'COMPLETED', result: 'FAILED', deviceMinutes: { total: 2.1 } },
        { arn: 'job-a', device: { name: 'Pixel 8a', arn: ALTA, os: '15' }, status: 'COMPLETED', result: 'PASSED', deviceMinutes: { total: 1.5 } },
      ],
    }));
    responder(/list-suites/, JSON.stringify({ suites: [{ name: 'Tests Suite', arn: 'suite' }] }));
    responder(/list-tests/, JSON.stringify({ tests: [{ arn: 'test' }] }));
    responder(/list-artifacts/, JSON.stringify({ artifacts: [{ name: 'Customer Artifacts', extension: 'zip', url: 'https://s3.aws/bundle.zip' }] }));
    global.fetch = jest.fn(async () => ({ ok: true, arrayBuffer: async () => zip.toBuffer() })) as any;
    const r: any = await servicio().getRunDevices(RUN);
    expect(r.devices.map((d: any) => [d.device, d.tier, d.result, d.deviceMinutes])).toEqual([
      ['Pixel 8a', 'alta', 'PASSED', 1.5],
      ['Moto G04', 'baja', 'FAILED', 2.1],
    ]);
    expect(r.devices[0].screenshotUrl).toMatch(/^\/device-farm\/screenshot\/.+\.png$/);
    for (const d of r.devices) fs.unlinkSync(servicio().getScreenshotPath(path.basename(d.screenshotUrl))!);
  });

  it('PU-HU6-14 si no puede sacar la captura de un dispositivo igual devuelve su resultado', async () => {
    awsConCuenta();
    responder(/list-jobs/, JSON.stringify({ jobs: [{ arn: 'job-a', device: { name: 'Pixel 8a', arn: ALTA }, status: 'COMPLETED', result: 'PASSED' }] }));
    responder(/list-suites/, new Error('ThrottlingException'));
    const r: any = await servicio().getRunDevices(RUN);
    expect(r.devices[0]).toMatchObject({ device: 'Pixel 8a', result: 'PASSED', screenshotUrl: null });
  });

  it('PU-HU6-15 el controlador pasa APK, YAML y dispositivos elegidos al servicio', async () => {
    const s = servicio();
    const c = new DeviceFarmController(s);
    const run = jest.spyOn(s, 'run').mockResolvedValue({ ok: 1 } as any);
    jest.spyOn(s, 'status').mockResolvedValue({ available: true } as any);
    jest.spyOn(s, 'listDevices').mockResolvedValue({ available: true, devices: [] } as any);
    const dev = jest.spyOn(s, 'getRunDevices').mockResolvedValue({ available: true, devices: [] } as any);
    await c.run('apk-1', { flowYaml: 'appId: x', deviceArns: [ALTA] });
    await c.getRunDevices(encodeURIComponent(RUN));
    expect(run).toHaveBeenCalledWith('apk-1', 'appId: x', [ALTA]);
    expect(dev).toHaveBeenCalledWith(RUN);
    expect(await c.status()).toEqual({ available: true });
    expect(await c.listDevices()).toEqual({ available: true, devices: [] });
  });

  it('PU-HU6-16 el controlador decodifica el ARN de la URL y protege la carpeta de capturas', async () => {
    awsConCuenta();
    responder(/get-run/, JSON.stringify({ run: { status: 'COMPLETED', result: 'PASSED' } }));
    const c = new DeviceFarmController(servicio());
    await c.getRun(encodeURIComponent(RUN));
    expect(comandos.some((x) => x.includes(`get-run --arn ${RUN}`))).toBe(true);
    expect(() => c.getScreenshot('../../.env', {} as any)).toThrow('Screenshot no encontrado');
  });
});
