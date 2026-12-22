// HU2 - Subir y analizar un APK (Sprint 1)
import { BadRequestException } from '@nestjs/common';
import AdmZip = require('adm-zip');
import * as fs from 'fs';
import * as path from 'path';
import { ApkController } from './apk.controller';
import { ApkService } from './apk.service';
import { apkStore } from './apk-store';

const MUESTRA = path.join(__dirname, '..', '..', '..', 'sample-app', 'output', 'mobile-audit-sample.apk');
const creados: string[] = [];

function archivo(nombre: string, buffer: Buffer): Express.Multer.File {
  return { originalname: nombre, buffer } as Express.Multer.File;
}

function apkArmado(): Buffer {
  const zip = new AdmZip();
  zip.addFile('lib/arm64-v8a/libapp.so', Buffer.from('https://api.tienda-condominio.com/v1/productos'));
  zip.addFile('lib/armeabi-v7a/libapp.so', Buffer.from('x'));
  zip.addFile('lib/x86_64/libflutter.so', Buffer.from('http://schemas.android.com/apk/res/android'));
  zip.addFile('classes.dex', Buffer.from('http://pagos.condominio.bo/cobro https://www.w3.org/2000/svg https://cdn.x.com/logo.png'));
  zip.addFile('assets/config.json', Buffer.from('{"url":"https://backend.condominio.bo/api"}'));
  return zip.toBuffer();
}

async function subir(service: ApkService, nombre: string, buffer: Buffer) {
  const r = await service.uploadAndParse(archivo(nombre, buffer));
  creados.push(r.filePath);
  return r;
}

afterAll(() => creados.forEach((f) => fs.existsSync(f) && fs.unlinkSync(f)));

describe('HU2 - Subir y analizar un APK', () => {
  const service = new ApkService();

  it('PU-HU2-01 rechaza la petición sin archivo (400)', async () => {
    await expect(service.uploadAndParse(undefined as any)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('PU-HU2-02 acepta solo archivos con extensión .apk (400 para .zip o .ipa)', async () => {
    await expect(service.uploadAndParse(archivo('tienda.ipa', Buffer.from('x')))).rejects.toThrow('Solo se aceptan archivos .apk');
    await expect(service.uploadAndParse(archivo('tienda.zip', Buffer.from('x')))).rejects.toBeInstanceOf(BadRequestException);
  });

  it('PU-HU2-03 lee el AndroidManifest real: paquete, versión, SDK y permisos', async () => {
    const r = await subir(service, 'mobile-audit-sample.apk', fs.readFileSync(MUESTRA));
    expect(r.manifest.package).toBe('com.mobileaudit.sample');
    expect(r.manifest.versionName).toBe('1.0');
    expect(r.manifest.usesSdk).toEqual({ minSdkVersion: 24, targetSdkVersion: 30 });
    expect(r.manifest.usesPermissions.map((p: any) => p.name)).toContain('android.permission.INTERNET');
  });

  it('PU-HU2-04 asigna un id único, guarda el archivo y registra tamaño y fecha', async () => {
    const buf = fs.readFileSync(MUESTRA);
    const a = await subir(service, 'a.apk', buf);
    const b = await subir(service, 'b.APK', buf);
    expect(a.id).not.toBe(b.id);
    expect(fs.existsSync(a.filePath)).toBe(true);
    expect(a.sizeBytes).toBe(buf.length);
    expect(Number.isNaN(Date.parse(a.uploadedAt))).toBe(false);
  });

  it('PU-HU2-05 detecta las arquitecturas de CPU por las carpetas lib/', async () => {
    const r = await subir(service, 'armado.apk', apkArmado());
    expect(r.architectures.sort()).toEqual(['arm64-v8a', 'armeabi-v7a', 'x86_64']);
  });

  it('PU-HU2-06 extrae las URL embebidas y descarta el ruido (esquemas, w3.org, imágenes)', async () => {
    const r = await subir(service, 'armado.apk', apkArmado());
    expect(r.embeddedUrls).toEqual(
      expect.arrayContaining([
        'https://api.tienda-condominio.com/v1/productos',
        'http://pagos.condominio.bo/cobro',
        'https://backend.condominio.bo/api',
      ]),
    );
    expect(r.embeddedUrls.some((u) => u.includes('schemas.android.com') || u.includes('w3.org') || u.endsWith('.png'))).toBe(false);
  });

  it('PU-HU2-07 un APK que no se puede leer no corta la subida: el manifiesto trae parseError', async () => {
    const r = await subir(service, 'roto.apk', apkArmado());
    expect(r.manifest.parseError).toBeTruthy();
  });

  it('PU-HU2-08 get() devuelve el APK guardado y list() lo incluye', async () => {
    const r = await subir(service, 'mobile-audit-sample.apk', fs.readFileSync(MUESTRA));
    expect(service.get(r.id).originalName).toBe('mobile-audit-sample.apk');
    expect(service.list().map((x) => x.id)).toContain(r.id);
  });

  it('PU-HU2-09 get() de un id inexistente responde 400 con un mensaje claro', () => {
    expect(() => service.get('no-existe')).toThrow('No existe un APK analizado con id no-existe');
  });

  it('PU-HU2-10 get() recupera desde el disco un APK subido antes de reiniciar el servidor', async () => {
    const r = await subir(service, 'armado.apk', apkArmado());
    (apkStore as any).items.delete(r.id);
    const recuperado = service.get(r.id);
    expect(recuperado.architectures.length).toBe(3);
    expect(recuperado.sizeBytes).toBe(fs.statSync(r.filePath).size);
  });

  describe('ApkController', () => {
    const controller = new ApkController(service);

    it('PU-HU2-11 responde un resumen del manifiesto con paquete, SDK, permisos y cantidad de URL', async () => {
      const file = archivo('mobile-audit-sample.apk', fs.readFileSync(MUESTRA));
      const r: any = await controller.upload(file);
      creados.push(service.get(r.id).filePath);
      expect(r.manifestSummary.package).toBe('com.mobileaudit.sample');
      expect(r.manifestSummary.minSdkVersion).toBe(24);
      expect(r.manifestSummary.targetSdkVersion).toBe(30);
      expect(r.embeddedUrlsCount).toBe(r.embeddedUrls.length);
    });

    it('PU-HU2-12 si el manifiesto no se pudo leer, el resumen avisa el error', async () => {
      const r: any = await controller.upload(archivo('roto.apk', apkArmado()));
      creados.push(service.get(r.id).filePath);
      expect(r.manifestSummary.error).toBeTruthy();
    });

    it('PU-HU2-13 el listado devuelve solo id, nombre y fecha', () => {
      const fila = controller.list()[0];
      expect(Object.keys(fila).sort()).toEqual(['id', 'originalName', 'uploadedAt']);
      expect(controller.getOne(fila.id).id).toBe(fila.id);
    });
  });
});
