// Pruebas de integración del Sprint 2: HU4 (prueba funcional), HU5 (rendimiento, va junto con HU4),
// HU6 (portabilidad en AWS Device Farm, contra la cuenta real de AWS) y HU7 (reportes con datos en PostgreSQL).
import { INestApplication } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { levantarApp, limpiarBase } from './app-prueba';

jest.setTimeout(60000);
const MUESTRA = path.join(__dirname, '..', '..', 'sample-app', 'output', 'mobile-audit-sample.apk');
let app: INestApplication;
let prisma: PrismaService;
let apkId: string;
let token: string;
let otroToken: string;

async function cuenta(email: string) {
  const r = await request(app.getHttpServer()).post('/auth/register').send({ email, password: 'Clave123' }).expect(201);
  return r.body;
}

async function datosDe(userId: string, n: number) {
  const flujo = await prisma.yamlFlow.create({ data: { userId, appPackage: 'bo.condominio.tienda', content: 'appId: bo.condominio.tienda\n---\n- launchApp' } });
  for (let i = 0; i < n; i++) {
    await prisma.testRun.create({
      data: { userId, yamlFlowId: flujo.id, passed: i % 2 === 0, cpuMs: 1000 + i * 200, startupMs: 700, memoryPeakMb: 180, jankPercent: 4, createdAt: new Date(`2026-10-0${i + 5}T10:00:00Z`) },
    });
  }
  await prisma.portabilityRun.create({
    data: {
      userId, yamlFlowId: flujo.id, awsRunArn: 'arn:aws:devicefarm:us-west-2:0:run:p/r', consoleUrl: 'https://console.aws.amazon.com',
      createdAt: new Date('2026-10-08T10:00:00Z'),
      devices: { create: [
        { deviceName: 'Google Pixel 8a', tier: 'alta', osVersion: '15', result: 'PASSED' },
        { deviceName: 'Samsung Galaxy A15', tier: 'media', osVersion: '14', result: 'PASSED' },
        { deviceName: 'Motorola Moto G04', tier: 'baja', osVersion: '14', result: 'FAILED' },
      ] },
    },
  });
}

beforeAll(async () => {
  ({ app, prisma } = await levantarApp());
  await limpiarBase(prisma);
  const yo = await cuenta('qa@condominio.bo');
  const otro = await cuenta('otro@condominio.bo');
  token = yo.token;
  otroToken = otro.token;
  await datosDe(yo.id, 3);
  await datosDe(otro.id, 1);
  const r = await request(app.getHttpServer()).post('/apk/upload').attach('file', MUESTRA).expect(201);
  apkId = r.body.id;
});
afterAll(async () => {
  fs.rmSync(path.join(process.cwd(), 'uploads', `${apkId}.apk`), { force: true });
  await limpiarBase(prisma);
  await app.close();
});

describe('Sprint 2 - Integración', () => {
  describe('HU4 y HU5 - Prueba funcional con medición de rendimiento', () => {
    it('INT-S2-01 GET /functional-test/status informa qué herramienta falta en el servidor', async () => {
      const r = await request(app.getHttpServer()).get('/functional-test/status').expect(200);
      expect(r.body.available).toBe(false);
      expect(r.body.message).toMatch(/Maestro|adb/);
    });

    it('INT-S2-02 POST /functional-test/apk/:id sin adb ni Maestro no ejecuta nada y lo explica', async () => {
      const r = await request(app.getHttpServer()).post(`/functional-test/apk/${apkId}`).send({ flowYaml: 'appId: com.mobileaudit.sample' }).expect(201);
      expect(r.body).toEqual({ available: false, message: 'Falta adb o Maestro. Ver /functional-test/status.' });
    });

    it('INT-S2-03 GET /functional-test/devices sin teléfonos conectados devuelve una lista vacía', async () => {
      const r = await request(app.getHttpServer()).get('/functional-test/devices').expect(200);
      expect(r.body).toEqual([]);
    });

    it('INT-S2-04 POST /functional-test/apk/:id/multi sin teléfonos USB responde que no hay dispositivos', async () => {
      const r = await request(app.getHttpServer()).post(`/functional-test/apk/${apkId}/multi`).send({}).expect(201);
      expect(r.body.message).toBe('No hay ningún dispositivo conectado por USB.');
    });

    it('INT-S2-05 GET /functional-test/screenshot no deja leer archivos fuera de la carpeta (404)', async () => {
      await request(app.getHttpServer()).get('/functional-test/screenshot/..%2F..%2F.env').expect(404);
    });
  });

  describe('HU6 - Portabilidad en AWS Device Farm (cuenta real)', () => {
    it('INT-S2-06 GET /device-farm/status se conecta a AWS con las credenciales configuradas', async () => {
      const r = await request(app.getHttpServer()).get('/device-farm/status').expect(200);
      expect(r.body.available).toBe(true);
      expect(r.body.account).toMatch(/^\d{12}$/);
    });

    it('INT-S2-07 POST /device-farm/apk/:id con un APK que no existe responde 400 antes de subir nada a AWS', async () => {
      const r = await request(app.getHttpServer())
        .post('/device-farm/apk/no-existe')
        .send({ flowYaml: 'appId: com.mobileaudit.sample\n---\n- launchApp' })
        .expect(400);
      expect(r.body.message).toContain('No existe un APK analizado');
    });

    it('INT-S2-08 GET /device-farm/screenshot no deja leer archivos fuera de la carpeta (404)', async () => {
      await request(app.getHttpServer()).get('/device-farm/screenshot/..%2F..%2F.env').expect(404);
    });

    it('INT-S2-09 GET /device-farm/screenshot de un archivo inexistente responde 404', async () => {
      await request(app.getHttpServer()).get('/device-farm/screenshot/no-existe.png').expect(404);
    });
  });

  describe('HU7 - Reportes', () => {
    it('INT-S2-10 POST /reports/query sin token responde 401', async () => {
      await request(app.getHttpServer()).post('/reports/query').send({ text: 'rendimiento' }).expect(401);
    });

    it('INT-S2-11 POST /reports/query con un token alterado responde 401', async () => {
      await request(app.getHttpServer()).post('/reports/query').set('Authorization', `Bearer ${token}x`).send({ text: 'todo' }).expect(401);
    });

    it('INT-S2-12 el resumen general del 2026 cuenta solo los datos del usuario del token', async () => {
      const r = await request(app.getHttpServer()).post('/reports/query').set('Authorization', `Bearer ${token}`).send({ text: 'resumen general del 2026' }).expect(201);
      expect([r.body.desde, r.body.hasta]).toEqual(['2026-01-01', '2026-12-31']);
      expect(r.body.total).toBe(3 + 1 + 1);
      const otro = await request(app.getHttpServer()).post('/reports/query').set('Authorization', `Bearer ${otroToken}`).send({ text: 'resumen general del 2026' }).expect(201);
      expect(otro.body.total).toBe(1 + 1 + 1);
    });

    it('INT-S2-13 un rango sin datos responde que no encontró nada', async () => {
      const r = await request(app.getHttpServer()).post('/reports/query').set('Authorization', `Bearer ${token}`).send({ text: 'todo', desde: '2025-01-01', hasta: '2025-12-31' }).expect(201);
      expect(r.body.total).toBe(0);
      expect(r.body.resumen).toBe('No encontré nada para ese pedido en el rango de fechas indicado.');
    });

    it('INT-S2-14 POST /reports/query sin texto responde 400', async () => {
      await request(app.getHttpServer()).post('/reports/query').set('Authorization', `Bearer ${token}`).send({ text: '' }).expect(400);
    });

    it('INT-S2-15 POST /reports/command que pide otro año se toma como reporte nuevo', async () => {
      const r = await request(app.getHttpServer()).post('/reports/command').set('Authorization', `Bearer ${token}`)
        .send({ instruccion: 'ahora lo del 2025', columnas: ['passed', 'cpuMs'] }).expect(201);
      expect(r.body).toEqual({ accion: 'nuevo_reporte', columna: null, direccion: null });
    });

    it('INT-S2-16 POST /reports/command sin columnas responde 400', async () => {
      await request(app.getHttpServer()).post('/reports/command').set('Authorization', `Bearer ${token}`).send({ instruccion: 'ordená' }).expect(400);
    });
  });
});
