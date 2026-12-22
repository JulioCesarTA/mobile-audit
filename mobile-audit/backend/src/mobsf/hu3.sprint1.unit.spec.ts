// HU3 - Análisis estático de seguridad del APK (Sprint 1)
import AdmZip = require('adm-zip');
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { MobSfController } from './mobsf.controller';
import { MobSfService } from './mobsf.service';

const MUESTRA = path.join(__dirname, '..', '..', '..', 'sample-app', 'output', 'mobile-audit-sample.apk');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'hu3-'));
const fetchOriginal = global.fetch;

function zipCon(archivos: Record<string, string>): string {
  const zip = new AdmZip();
  for (const [n, c] of Object.entries(archivos)) zip.addFile(n, Buffer.from(c));
  const f = path.join(TMP, `${Math.random().toString(36).slice(2)}.apk`);
  zip.writeZip(f);
  return f;
}

function apk(manifest: any, archivos: Record<string, string> = { 'classes.dex': '' }) {
  const filePath = zipCon(archivos);
  return { id: 'apk-' + Math.random().toString(36).slice(2), filePath, originalName: 'tienda.apk', sizeBytes: 2 * 1024 * 1024, manifest };
}

function servicio(apks: any[]) {
  const apkService = { get: jest.fn((id: string) => apks.find((a) => a.id === id)) } as any;
  return new MobSfService(apkService);
}

const SEGURO = { package: 'bo.condominio.tienda', versionName: '2.1', versionCode: 21, application: { allowBackup: false } };

beforeEach(() => {
  // MobSF Server apagado: se usa el motor nativo
  global.fetch = jest.fn(async () => {
    throw new Error('ECONNREFUSED');
  }) as any;
});
afterAll(async () => {
  // getStatus() deja un temporizador de 2 s (corte de la consulta a MobSF): se espera a que termine
  await new Promise((r) => setTimeout(r, 2100));
  global.fetch = fetchOriginal;
  fs.rmSync(TMP, { recursive: true, force: true });
});

describe('HU3 - Análisis estático de seguridad', () => {
  it('PU-HU3-01 sin MobSF Server informa que usará el motor nativo', async () => {
    const st = await servicio([]).getStatus();
    expect(st.available).toBe(false);
    expect(st.mode).toBe('native_engine_ready');
  });

  it('PU-HU3-02 con MobSF Server en línea (200 o 401) lo informa disponible', async () => {
    global.fetch = jest.fn(async () => ({ ok: false, status: 401 })) as any;
    const st = await servicio([]).getStatus();
    expect(st.available).toBe(true);
    expect(st.mode).toBe('mobsf_docker');
  });

  it('PU-HU3-03 una app sin hallazgos obtiene 100 puntos, grado A+ y riesgo BAJO', async () => {
    const a = apk(SEGURO);
    const r = await servicio([a]).analyzeApk(a.id);
    expect(r.engine).toBe('native_static_engine');
    expect(r.findings).toHaveLength(0);
    expect([r.securityScore, r.grade, r.riskLevel]).toEqual([100, 'A+', 'BAJO']);
  });

  it('PU-HU3-04 detecta android:debuggable="true" como hallazgo ALTO (CWE-215)', async () => {
    const a = apk({ ...SEGURO, application: { allowBackup: false, debuggable: true } });
    const r = await servicio([a]).analyzeApk(a.id);
    expect(r.findings.map((f) => [f.id, f.severity, f.cwe])).toEqual([['flag-debuggable', 'high', 'CWE-215']]);
    expect(r.securityScore).toBe(85);
  });

  it('PU-HU3-05 detecta allowBackup (por defecto activo) como hallazgo MEDIO', async () => {
    const a = apk({ ...SEGURO, application: {} });
    const r = await servicio([a]).analyzeApk(a.id);
    expect(r.findings.map((f) => f.id)).toEqual(['flag-allow-backup']);
    expect(r.securityScore).toBe(92);
  });

  it('PU-HU3-06 detecta el tráfico HTTP en texto claro como hallazgo ALTO', async () => {
    const a = apk({ ...SEGURO, application: { allowBackup: false, usesCleartextTraffic: 'true' } });
    const r = await servicio([a]).analyzeApk(a.id);
    expect(r.findings[0]).toMatchObject({ id: 'flag-cleartext-traffic', severity: 'high', cwe: 'CWE-319' });
  });

  it('PU-HU3-07 clasifica los permisos peligrosos y descuenta 2 puntos por cada uno', async () => {
    const perms = ['android.permission.CAMERA', 'android.permission.READ_CONTACTS', 'android.permission.INTERNET'].map((name) => ({ name }));
    const a = apk({ ...SEGURO, usesPermissions: perms });
    const r = await servicio([a]).analyzeApk(a.id);
    expect(r.stats).toMatchObject({ totalPermissions: 3, dangerousPermissions: 2, normalPermissions: 1 });
    expect(r.permissions.find((p) => p.name.endsWith('CAMERA'))!.status).toBe('dangerous');
    expect(r.securityScore).toBe(96);
  });

  it('PU-HU3-08 encuentra llaves de API escritas en el código (AWS y Google) como hallazgo ALTO', async () => {
    const a = apk(SEGURO, { 'classes.dex': 'k=AKIAABCDEFGHIJKLMNOP g=AIzaSyA1234567890abcdefghijklmnopqrstuv' });
    const r = await servicio([a]).analyzeApk(a.id);
    expect(r.stats.secretsCount).toBe(2);
    expect(r.findings.find((f) => f.id === 'secrets-hardcoded')!.cwe).toBe('CWE-798');
  });

  it('PU-HU3-09 marca los endpoints http:// y no los https://', async () => {
    const a = apk(SEGURO, { 'assets/conf.txt': 'http://pagos.condominio.bo/api https://seguro.condominio.bo/api' });
    const r = await servicio([a]).analyzeApk(a.id);
    expect(r.stats.insecureUrlsCount).toBe(1);
    expect(r.urls).toEqual(
      expect.arrayContaining([
        { url: 'http://pagos.condominio.bo/api', isHttp: true },
        { url: 'https://seguro.condominio.bo/api', isHttp: false },
      ]),
    );
  });

  it('PU-HU3-10 detecta rastreadores de terceros y criptografía débil (MD5)', async () => {
    const a = apk(SEGURO, { 'classes.dex': 'GoogleAnalytics firebase.crashlytics MessageDigest.getInstance("MD5")' });
    const r = await servicio([a]).analyzeApk(a.id);
    expect(r.trackers.sort()).toEqual(['Firebase Crashlytics', 'Google Analytics']);
    expect(r.findings.map((f) => f.id)).toContain('crypto-weak-hash');
  });

  it('PU-HU3-11 cuenta los componentes exportados y alerta si hay más de una actividad expuesta', async () => {
    const acts = [{ name: '.Main', exported: true }, { name: '.Pago', exported: 'true' }, { name: '.Interna', exported: false }];
    const a = apk({ ...SEGURO, application: { allowBackup: false, activities: acts } });
    const r = await servicio([a]).analyzeApk(a.id);
    expect(r.stats.activities).toEqual({ total: 3, exported: 2 });
    expect(r.findings.map((f) => f.id)).toEqual(['comp-exported-activities']);
  });

  it('PU-HU3-12 el puntaje nunca baja de 10 y con puntaje bajo el riesgo es CRÍTICO y el grado F', async () => {
    const app = { debuggable: true, usesCleartextTraffic: true, activities: [{ name: 'a', exported: true }, { name: 'b', exported: true }] };
    const perms = Object.keys({
      'android.permission.CAMERA': 1, 'android.permission.RECORD_AUDIO': 1, 'android.permission.READ_CONTACTS': 1,
      'android.permission.SEND_SMS': 1, 'android.permission.READ_CALL_LOG': 1, 'android.permission.ACCESS_FINE_LOCATION': 1, 'android.permission.RECEIVE_SMS': 1,
    }).map((name) => ({ name }));
    const a = apk({ ...SEGURO, usesPermissions: perms, application: app }, {
      'classes.dex': 'AKIAABCDEFGHIJKLMNOP http://a.condominio.bo/x MessageDigest.getInstance("MD5")',
    });
    const r = await servicio([a]).analyzeApk(a.id);
    expect(r.securityScore).toBe(10);
    expect([r.grade, r.riskLevel]).toEqual(['F', 'CRÍTICO']);
  });

  it('PU-HU3-13 analiza el APK de muestra real del proyecto (debuggable y allowBackup)', async () => {
    const a = { id: 'muestra', filePath: MUESTRA, originalName: 'mobile-audit-sample.apk', sizeBytes: fs.statSync(MUESTRA).size, manifest: {} };
    const r = await servicio([a]).analyzeApk('muestra');
    expect(r.packageName).toBe('com.mobileaudit.sample');
    expect(r.findings.map((f) => f.id)).toEqual(expect.arrayContaining(['flag-debuggable', 'flag-allow-backup']));
  });

  it('PU-HU3-14 guarda el reporte y lo devuelve en Markdown y en HTML imprimible', async () => {
    const a = apk({ ...SEGURO, application: { debuggable: true, allowBackup: false } });
    const s = servicio([a]);
    const r = await s.analyzeApk(a.id);
    expect(s.getReport(a.id)).toBe(r);
    expect(s.generateMarkdown(r)).toContain('**85 / 100** (Calificación: **A**)');
    const pdf = await s.getPdfBuffer(a.id);
    expect(pdf.contentType).toBe('text/html');
    expect(pdf.buffer.toString()).toContain('bo.condominio.tienda');
  });

  it('PU-HU3-15 si el APK no existe responde 404', async () => {
    await expect(servicio([]).analyzeApk('nada')).rejects.toThrow('APK con ID nada no encontrado.');
  });

  it('PU-HU3-16 con MobSF Server disponible usa su puntaje y su informe', async () => {
    const a = apk(SEGURO);
    global.fetch = jest.fn(async (url: string) => {
      if (url.endsWith('/scans')) return { ok: true, status: 200 };
      if (url.endsWith('/upload')) return { ok: true, json: async () => ({ hash: 'h123' }) };
      return { ok: true, json: async () => ({ appsec: { security_score: 62, high: [], warning: [], info: [] }, package_name: 'bo.condominio.tienda' }) };
    }) as any;
    const r = await servicio([a]).analyzeApk(a.id);
    expect(r.engine).toBe('mobsf_server');
    expect(r.mobsfHash).toBe('h123');
    expect([r.securityScore, r.grade, r.riskLevel]).toEqual([62, 'C', 'ALTO']);
  });

  it('PU-HU3-17 traduce el informe de MobSF Server: severidades, CWE, permisos, componentes, URL y rastreadores', async () => {
    const a = apk(SEGURO);
    const scan = {
      appsec: {
        security_score: 48,
        critical: [{ title: 'Clave AWS en el código', description: 'aws key', section: 'secrets' }],
        high: [{ title: 'App depurable', description: 'debuggable' }],
        warning: [{ title: 'Backup habilitado', description: 'backup', section: 'manifest' }],
        low: [{ title: 'Uso de logs', description: 'logs' }],
        info: [{ title: 'App depurable', description: 'repetido: no se cuenta dos veces' }],
      },
      manifest_analysis: { manifest_findings: [{ title: 'Activity exportada', severity: 'warning', description: 'Main' }] },
      code_analysis: { findings: { android_md5: { metadata: { description: 'MD5 es débil', severity: 'warning', cwe: 'CWE-327', cvss: 5.9 } } } },
      permissions: {
        'android.permission.CAMERA': { status: 'dangerous', info: 'cámara' },
        'android.permission.INTERNET': { status: 'normal' },
      },
      activities: ['.Main', '.Pago'], exported_activities: ['.Main'], services: ['.Sync'], receivers: [], providers: [],
      secrets: ['AKIA...'],
      urls: ['http://pagos.condominio.bo', { url: 'https://api.condominio.bo' }],
      trackers: { trackers: [{ name: 'Google Firebase Analytics' }] },
      app_name: 'Tienda', package_name: 'bo.condominio.tienda', version_name: '2.1', version_code: 21,
    };
    global.fetch = jest.fn(async (url: string) => {
      if (url.endsWith('/scans')) return { ok: true, status: 200 };
      if (url.endsWith('/upload')) return { ok: true, json: async () => ({ hash: 'h9' }) };
      return { ok: true, json: async () => scan };
    }) as any;
    const r = await servicio([a]).analyzeApk(a.id);
    // MobSF marca como "warning" lo de manifiesto y código: Mobile Audit lo cuenta como informativo
    expect(r.stats).toMatchObject({ high: 2, medium: 1, low: 1, info: 2, totalFindings: 6 });
    expect(r.findings.find((f) => f.title === 'Clave AWS en el código')!.category).toBe('MobSF Secrets');
    expect(r.findings.find((f) => f.title === 'MD5 es débil')).toMatchObject({ cwe: 'CWE-327', cvss: 5.9 });
    expect(r.stats).toMatchObject({ dangerousPermissions: 1, totalComponents: 3, exportedComponents: 1, secretsCount: 1, insecureUrlsCount: 1, trackersCount: 1 });
    expect([r.appName, r.versionName, r.grade, r.riskLevel]).toEqual(['Tienda', '2.1', 'F', 'ALTO']);
  });

  it('PU-HU3-18 con MobSF Server el PDF oficial se descarga de MobSF', async () => {
    const a = apk(SEGURO);
    global.fetch = jest.fn(async (url: string) => {
      if (url.endsWith('/scans')) return { ok: true, status: 200 };
      if (url.endsWith('/upload')) return { ok: true, json: async () => ({ hash: 'h7' }) };
      if (url.endsWith('/download_pdf')) return { ok: true, arrayBuffer: async () => Buffer.from('%PDF-1.7') };
      return { ok: true, json: async () => ({ appsec: { security_score: 90 }, package_name: 'bo.condominio.tienda' }) };
    }) as any;
    const s = servicio([a]);
    await s.analyzeApk(a.id);
    const pdf = await s.getPdfBuffer(a.id);
    expect(pdf.contentType).toBe('application/pdf');
    expect(pdf.filename).toBe('mobsf-security-report-bo.condominio.tienda.pdf');
  });

  it('PU-HU3-19 si MobSF Server falla durante el escaneo, cae al motor nativo', async () => {
    const a = apk(SEGURO);
    global.fetch = jest.fn(async (url: string) => {
      if (url.endsWith('/scans')) return { ok: true, status: 200 };
      return { ok: false, status: 500, text: async () => 'error interno' };
    }) as any;
    const r = await servicio([a]).analyzeApk(a.id);
    expect(r.engine).toBe('native_static_engine');
  });

  describe('MobSfController', () => {
    it('PU-HU3-20 el reporte se pide una vez y después sale de la memoria', async () => {
      const a = apk(SEGURO);
      const s = servicio([a]);
      const spy = jest.spyOn(s, 'analyzeApk');
      const c = new MobSfController(s);
      await c.scanApk(a.id);
      await c.getReport(a.id);
      expect(spy).toHaveBeenCalledTimes(1);
    });

    it('PU-HU3-21 descarga el reporte en JSON y Markdown con el nombre del paquete', async () => {
      const a = apk(SEGURO);
      const c = new MobSfController(servicio([a]));
      const headers: Record<string, string> = {};
      let cuerpo: any;
      const res: any = { setHeader: (k: string, v: string) => (headers[k] = v), send: (b: any) => (cuerpo = b) };
      await c.downloadJson(a.id, res);
      expect(headers['Content-Disposition']).toContain('mobsf-report-bo.condominio.tienda.json');
      expect(JSON.parse(cuerpo).packageName).toBe('bo.condominio.tienda');
      await c.downloadMarkdown(a.id, res);
      expect(headers['Content-Type']).toContain('text/markdown');
      await c.downloadPdf(a.id, res);
      expect(headers['Content-Type']).toBe('text/html');
      expect((await c.getStatus()).available).toBe(false);
    });
  });
});
