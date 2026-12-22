// Pruebas de integración del Sprint 1: HU1 (registro e inicio de sesión), HU2 (subir y analizar un APK)
// y HU3 (análisis estático de seguridad). Controlador + servicio + PostgreSQL reales, por HTTP.
import { INestApplication } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { levantarApp, limpiarBase } from './app-prueba';

const MUESTRA = path.join(__dirname, '..', '..', 'sample-app', 'output', 'mobile-audit-sample.apk');
let app: INestApplication;
let prisma: PrismaService;
let apkId: string;
const subidos: string[] = [];

beforeAll(async () => {
  ({ app, prisma } = await levantarApp());
  await limpiarBase(prisma);
});
afterAll(async () => {
  for (const id of subidos) fs.rmSync(path.join(process.cwd(), 'uploads', `${id}.apk`), { force: true });
  await limpiarBase(prisma);
  await app.close();
  // MobsfService.getStatus deja un temporizador de 2 s para cortar la consulta al servidor MobSF.
  await new Promise((r) => setTimeout(r, 2100));
});

describe('Sprint 1 - Integración', () => {
  describe('HU1 - Registro e inicio de sesión', () => {
    it('INT-S1-01 POST /auth/register crea la cuenta y devuelve un token', async () => {
      const r = await request(app.getHttpServer()).post('/auth/register').send({ email: 'qa@condominio.bo', password: 'Clave123' }).expect(201);
      expect(r.body.email).toBe('qa@condominio.bo');
      expect(r.body.token.split('.')).toHaveLength(3);
    });

    it('INT-S1-02 la contraseña queda cifrada en la tabla users', async () => {
      const u = await prisma.user.findUnique({ where: { email: 'qa@condominio.bo' } });
      expect(u!.passwordHash).toMatch(/^\$2[aby]\$10\$/);
    });

    it('INT-S1-03 POST /auth/register con un email repetido responde 409', async () => {
      const r = await request(app.getHttpServer()).post('/auth/register').send({ email: 'qa@condominio.bo', password: 'otra' }).expect(409);
      expect(r.body.message).toBe('Ya existe un usuario con ese email.');
    });

    it('INT-S1-04 POST /auth/register sin contraseña responde 400', async () => {
      await request(app.getHttpServer()).post('/auth/register').send({ email: 'x@condominio.bo' }).expect(400);
    });

    it('INT-S1-05 POST /auth/login con los datos correctos devuelve el mismo usuario', async () => {
      const r = await request(app.getHttpServer()).post('/auth/login').send({ email: 'qa@condominio.bo', password: 'Clave123' }).expect(201);
      const u = await prisma.user.findUnique({ where: { email: 'qa@condominio.bo' } });
      expect(r.body.id).toBe(u!.id);
    });

    it('INT-S1-06 POST /auth/login con una contraseña incorrecta responde 401', async () => {
      await request(app.getHttpServer()).post('/auth/login').send({ email: 'qa@condominio.bo', password: 'mala' }).expect(401);
    });
  });

  describe('HU2 - Subir y analizar un APK', () => {
    it('INT-S1-07 POST /apk/upload analiza el APK de muestra y resume su manifiesto', async () => {
      const r = await request(app.getHttpServer()).post('/apk/upload').attach('file', MUESTRA).expect(201);
      apkId = r.body.id;
      subidos.push(apkId);
      expect(r.body.manifestSummary).toMatchObject({ package: 'com.mobileaudit.sample', minSdkVersion: 24, targetSdkVersion: 30 });
      expect(r.body.manifestSummary.usesPermissions).toHaveLength(5);
      expect(fs.existsSync(path.join(process.cwd(), 'uploads', `${apkId}.apk`))).toBe(true);
    });

    it('INT-S1-08 POST /apk/upload con un archivo que no es .apk responde 400', async () => {
      const r = await request(app.getHttpServer()).post('/apk/upload').attach('file', Buffer.from('hola'), 'notas.txt').expect(400);
      expect(r.body.message).toBe('Solo se aceptan archivos .apk por ahora.');
    });

    it('INT-S1-09 POST /apk/upload sin archivo responde 400', async () => {
      await request(app.getHttpServer()).post('/apk/upload').expect(400);
    });

    it('INT-S1-10 GET /apk lista el APK subido', async () => {
      const r = await request(app.getHttpServer()).get('/apk').expect(200);
      expect(r.body.map((x: any) => x.id)).toContain(apkId);
    });

    it('INT-S1-11 GET /apk/:id devuelve el análisis completo y un id inexistente responde 400', async () => {
      const r = await request(app.getHttpServer()).get(`/apk/${apkId}`).expect(200);
      expect(r.body.manifest.package).toBe('com.mobileaudit.sample');
      await request(app.getHttpServer()).get('/apk/no-existe').expect(400);
    });
  });

  describe('HU3 - Análisis estático de seguridad', () => {
    it('INT-S1-12 GET /mobsf/status sin MobSF Server informa el motor nativo', async () => {
      const r = await request(app.getHttpServer()).get('/mobsf/status').expect(200);
      expect(r.body.mode).toBe('native_engine_ready');
    });

    it('INT-S1-13 POST /mobsf/scan/:id encuentra debuggable y allowBackup en el APK de muestra', async () => {
      const r = await request(app.getHttpServer()).post(`/mobsf/scan/${apkId}`).expect(201);
      expect(r.body.engine).toBe('native_static_engine');
      expect(r.body.findings.map((f: any) => f.id)).toEqual(expect.arrayContaining(['flag-debuggable', 'flag-allow-backup']));
      expect(r.body.securityScore).toBeLessThanOrEqual(77);
    });

    it('INT-S1-14 GET /mobsf/report/:id devuelve el mismo informe guardado', async () => {
      const a = await request(app.getHttpServer()).post(`/mobsf/scan/${apkId}`).expect(201);
      const b = await request(app.getHttpServer()).get(`/mobsf/report/${apkId}`).expect(200);
      expect(b.body.analyzedAt).toBe(a.body.analyzedAt);
    });

    it('INT-S1-15 GET /mobsf/report/:id/json descarga el informe como archivo', async () => {
      const r = await request(app.getHttpServer()).get(`/mobsf/report/${apkId}/json`).expect(200);
      expect(r.headers['content-disposition']).toBe('attachment; filename="mobsf-report-com.mobileaudit.sample.json"');
    });

    it('INT-S1-16 GET /mobsf/report/:id/markdown y /pdf descargan el informe legible', async () => {
      const md = await request(app.getHttpServer()).get(`/mobsf/report/${apkId}/markdown`).expect(200);
      expect(md.text).toContain('# Reporte de Análisis Estático de Seguridad');
      const pdf = await request(app.getHttpServer()).get(`/mobsf/report/${apkId}/pdf`).expect(200);
      expect(pdf.headers['content-type']).toContain('text/html');
    });

    it('INT-S1-17 POST /mobsf/scan de un APK que no existe responde 400', async () => {
      await request(app.getHttpServer()).post('/mobsf/scan/no-existe').expect(400);
    });
  });
});
