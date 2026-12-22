// HU4 - Ejecutar prueba funcional automatizada con Maestro (Sprint 2)
jest.mock('child_process', () => require('../../test/adb-falso').childProcessFalso);
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { comandos, flujos, reiniciar, responder, spawnTermina } from '../../test/adb-falso';
import { FunctionalTestController } from './functional-test.controller';
import { FunctionalTestService } from './functional-test.service';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'hu4-'));
const CAPTURAS = path.join(process.cwd(), 'uploads', 'screenshots');
const APK = { id: 'apk-1', filePath: path.join(TMP, 'tienda.apk'), manifest: { package: 'bo.condominio.tienda' } };
const fetchOriginal = global.fetch;

function servicio(apk: any = APK) {
  const apkService = { get: jest.fn(() => apk) } as any;
  const performanceService = {
    measureDuringFlow: jest.fn(async (_pkg: string, work: () => Promise<any>) => ({ perf: { available: true, cpu: { totalCpuMs: 820 } }, result: await work() })),
  } as any;
  return { s: new FunctionalTestService(apkService, performanceService), performanceService };
}

function conMaestro() {
  fs.mkdirSync(path.join(TMP, 'tools', 'maestro', 'lib'), { recursive: true });
}

function telefonoOk() {
  responder(/version$/, 'Android Debug Bridge version 1.0.41');
  responder(/install -r/, 'Performing Streamed Install\nSuccess');
  responder(/am force-stop|logcat -c|input tap/, '');
  responder(/dumpsys activity activities/, 'mResumedActivity: bo.condominio.tienda/.MainActivity');
  responder(/logcat -d -b crash/, '');
  responder(/exec-out screencap/, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  responder(/uiautomator dump/, '<node text="Carrito (2)" /><node text="Pagar" />');
}

beforeEach(() => {
  reiniciar();
  jest.spyOn(process, 'cwd').mockReturnValue(TMP);
  global.fetch = jest.fn(async () => {
    throw new Error('Ollama apagado');
  }) as any;
});
afterEach(() => jest.restoreAllMocks());
afterAll(() => {
  global.fetch = fetchOriginal;
  fs.rmSync(TMP, { recursive: true, force: true });
});

describe('HU4 - Prueba funcional automatizada con Maestro', () => {
  it('PU-HU4-01 sin Maestro instalado el estado lo informa y no deja correr la prueba', async () => {
    responder(/version$/, 'Android Debug Bridge version 1.0.41');
    const st = await servicio().s.status();
    expect(st.available).toBe(false);
    expect(st.message).toContain('No se encontró Maestro');
  });

  it('PU-HU4-02 con Maestro pero sin adb pide instalar Android Platform Tools', async () => {
    conMaestro();
    responder(/version$/, new Error('adb no existe'));
    const st = await servicio().s.status();
    expect(st).toEqual({ available: false, message: 'No se encontró adb. Instalá Android Platform Tools.' });
  });

  it('PU-HU4-03 con Maestro y adb el estado queda disponible', async () => {
    conMaestro();
    telefonoOk();
    expect((await servicio().s.status()).available).toBe(true);
  });

  it('PU-HU4-04 sin adb la corrida responde que falta adb o Maestro', async () => {
    responder(/version$/, new Error('adb no existe'));
    const r: any = await servicio().s.runSmokeTest('apk-1');
    expect(r).toEqual({ available: false, message: 'Falta adb o Maestro. Ver /functional-test/status.' });
  });

  it('PU-HU4-05 si el APK no tiene nombre de paquete no se ejecuta nada', async () => {
    conMaestro();
    telefonoOk();
    const r: any = await servicio({ ...APK, manifest: {} }).s.runSmokeTest('apk-1');
    expect(r.error).toBe('No se pudo determinar el nombre de paquete del APK.');
    expect(comandos.some((c) => c.includes('install'))).toBe(false);
  });

  it('PU-HU4-06 si la instalación falla corta la corrida y la marca como fallida', async () => {
    conMaestro();
    telefonoOk();
    responder(/install -r/, new Error('INSTALL_FAILED_OLDER_SDK'));
    const r: any = await servicio().s.runSmokeTest('apk-1');
    expect(r.passed).toBe(false);
    expect(r.steps).toEqual([{ step: 'install', ok: false, detail: 'INSTALL_FAILED_OLDER_SDK' }]);
  });

  it('PU-HU4-07 flujo completo sin errores: instala, corre Maestro, revisa crashes y saca captura', async () => {
    conMaestro();
    telefonoOk();
    spawnTermina(0, 'Flow Passed');
    const { s, performanceService } = servicio();
    const r: any = await s.runSmokeTest('apk-1', 'appId: bo.condominio.tienda\n---\n- launchApp\n- tapOn: "Pagar"');
    expect(r.passed).toBe(true);
    expect(r.steps.map((x: any) => [x.step, x.ok])).toEqual([
      ['install', true],
      ['maestro-flow', true],
      ['crash-log-check', true],
      ['screenshot', true],
    ]);
    expect(r.summary).toBe('El flujo de Maestro se completó sin errores y no se detectó ningún crash.');
    expect(r.screenshot).toMatch(/^\/functional-test\/screenshot\/.+\.png$/);
    expect(performanceService.measureDuringFlow).toHaveBeenCalledWith('bo.condominio.tienda', expect.any(Function), undefined);
    expect(r.performance.cpu.totalCpuMs).toBe(820);
  });

  it('PU-HU4-08 sin YAML usa el flujo por defecto: abrir la app y sacar una captura', async () => {
    conMaestro();
    telefonoOk();
    await servicio().s.runSmokeTest('apk-1');
    expect(flujos[0]).toBe('appId: bo.condominio.tienda\n---\n- launchApp\n- waitForAnimationToEnd\n- takeScreenshot: mobile-audit-default\n');
  });

  it('PU-HU4-09 quita clearState: true del flujo para que funcione en Xiaomi, Realme y Oppo', async () => {
    conMaestro();
    telefonoOk();
    await servicio().s.runSmokeTest('apk-1', 'appId: x\n---\n- launchApp:\n    clearState: true\n- tapOn: "Pagar"');
    expect(flujos[0]).not.toContain('clearState');
    expect(flujos[0]).toContain('- launchApp');
  });

  it('PU-HU4-10 si Maestro termina con error la prueba falla y lo explica', async () => {
    conMaestro();
    telefonoOk();
    spawnTermina(1, 'Element not found: Pagar');
    const r: any = await servicio().s.runSmokeTest('apk-1');
    expect(r.passed).toBe(false);
    expect(r.summary).toContain('El flujo de Maestro no se completó');
    expect(r.steps[1].detail).toContain('Element not found: Pagar');
  });

  it('PU-HU4-11 si aparece un FATAL EXCEPTION en logcat la prueba falla por crash', async () => {
    conMaestro();
    telefonoOk();
    responder(/logcat -d -b crash/, 'FATAL EXCEPTION: main\nProcess: bo.condominio.tienda\njava.lang.NullPointerException');
    const r: any = await servicio().s.runSmokeTest('apk-1');
    expect(r.passed).toBe(false);
    expect(r.crashLog).toContain('NullPointerException');
    expect(r.summary).toBe('Se encontró un stack trace de crash durante o después del flujo.');
  });

  it('PU-HU4-11b el crash de otra app del teléfono no hace fallar la prueba', async () => {
    conMaestro();
    telefonoOk();
    responder(/logcat -d -b crash/, 'FATAL EXCEPTION: main\nProcess: com.otra.app\njava.lang.NullPointerException');
    const r: any = await servicio().s.runSmokeTest('apk-1');
    expect(r.crashLog).toBeNull();
    expect(r.passed).toBe(true);
  });

  it('PU-HU4-12 sin Ollama, el resultado usa el texto que quedó en la pantalla del teléfono', async () => {
    conMaestro();
    telefonoOk();
    const r: any = await servicio().s.runSmokeTest('apk-1');
    expect(r.funcionalidad).toBe('Sin clasificar (Ollama no disponible)');
    expect(r.resultado).toBe('Carrito (2) | Pagar');
  });

  it('PU-HU4-13 con Ollama, clasifica la funcionalidad probada', async () => {
    conMaestro();
    telefonoOk();
    global.fetch = jest.fn(async () => ({ json: async () => ({ response: '{"funcionalidad":"Pago","resultado":"Se pagó el carrito"}' }) })) as any;
    const r: any = await servicio().s.runSmokeTest('apk-1');
    expect([r.funcionalidad, r.resultado]).toEqual(['Pago', 'Se pagó el carrito']);
  });

  it('PU-HU4-14 si la captura falla lo informa como un paso fallido', async () => {
    conMaestro();
    telefonoOk();
    responder(/exec-out screencap/, new Error('device offline'));
    const r: any = await servicio().s.runSmokeTest('apk-1');
    expect(r.screenshot).toBeNull();
    expect(r.steps.find((x: any) => x.step === 'screenshot')).toEqual({ step: 'screenshot', ok: false, detail: 'device offline' });
  });

  it('PU-HU4-15 lista los dispositivos conectados con su modelo', async () => {
    responder(/version$/, 'ok');
    responder(/devices -l/, 'List of devices attached\nR58N12 device usb:1-1 model:SM_A325M\nemulator-5554 device product:sdk model:Pixel_7\n');
    expect(await servicio().s.listDevices()).toEqual([
      { serial: 'R58N12', model: 'SM A325M' },
      { serial: 'emulator-5554', model: 'Pixel 7' },
    ]);
  });

  it('PU-HU4-16 sin teléfonos conectados por USB no corre la prueba en varios dispositivos', async () => {
    responder(/version$/, 'ok');
    responder(/devices -l/, 'List of devices attached\n\n');
    expect(await servicio().s.runOnAllConnectedDevices('apk-1')).toEqual({ available: false, message: 'No hay ningún dispositivo conectado por USB.' });
  });

  it('PU-HU4-17 con varios teléfonos corre la misma prueba en cada uno (por número de serie)', async () => {
    conMaestro();
    telefonoOk();
    responder(/devices -l/, 'List of devices attached\nR58N12 device model:SM_A325M\nZY22 device model:moto_g04\n');
    const r: any = await servicio().s.runOnAllConnectedDevices('apk-1');
    expect(r.devices.map((d: any) => [d.serial, d.model, d.passed])).toEqual([
      ['R58N12', 'SM A325M', true],
      ['ZY22', 'moto g04', true],
    ]);
    expect(comandos.some((c) => c.includes('-s ZY22 install -r'))).toBe(true);
  });

  it('PU-HU4-18 acepta solo el diálogo «Instalar vía USB» de MIUI para que la instalación no se trabe', async () => {
    conMaestro();
    telefonoOk();
    let vistas = 0;
    responder(/dumpsys activity activities/, () => (++vistas <= 2 ? 'mResumedActivity: com.miui.securitycenter/.AdbInstallActivity' : 'otra'));
    responder(/uiautomator dump/, '<node text="Recordar mi elección" clickable="true" bounds="[10,20][30,40]" /><node text="Instalar" clickable="true" bounds="[100,200][300,400]" />');
    await servicio().s.runSmokeTest('apk-1');
    await new Promise((r) => setTimeout(r, 1200));
    expect(comandos).toEqual(expect.arrayContaining([expect.stringContaining('input tap 20 30'), expect.stringContaining('input tap 200 300')]));
  });

  it('PU-HU4-19 el controlador pasa el APK y el YAML al servicio', async () => {
    const { s } = servicio();
    const c = new FunctionalTestController(s);
    const run = jest.spyOn(s, 'runSmokeTest').mockResolvedValue({ ok: 1 } as any);
    const multi = jest.spyOn(s, 'runOnAllConnectedDevices').mockResolvedValue({ ok: 2 } as any);
    jest.spyOn(s, 'status').mockResolvedValue({ available: false } as any);
    jest.spyOn(s, 'listDevices').mockResolvedValue([]);
    await c.run('apk-1', { flowYaml: 'appId: x' });
    await c.runMulti('apk-1', {});
    expect(run).toHaveBeenCalledWith('apk-1', 'appId: x');
    expect(multi).toHaveBeenCalledWith('apk-1', undefined);
    expect(await c.status()).toEqual({ available: false });
    expect(await c.devices()).toEqual([]);
  });

  it('PU-HU4-20 el controlador entrega la captura sin permitir salir de la carpeta (path traversal)', () => {
    const c = new FunctionalTestController(servicio().s);
    const res: any = { sendFile: jest.fn() };
    expect(() => c.getScreenshot('../../etc/passwd', res)).toThrow('Screenshot no encontrado');
    fs.mkdirSync(CAPTURAS, { recursive: true });
    fs.writeFileSync(path.join(CAPTURAS, 'hu4-ok.png'), 'x');
    c.getScreenshot('hu4-ok.png', res);
    expect(res.sendFile).toHaveBeenCalledWith(path.join(CAPTURAS, 'hu4-ok.png'));
    fs.unlinkSync(path.join(CAPTURAS, 'hu4-ok.png'));
  });
});
