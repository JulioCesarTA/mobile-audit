// Levanta la aplicación NestJS completa (AppModule) en memoria para las pruebas de integración.
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';

export async function levantarApp(): Promise<{ app: INestApplication; prisma: PrismaService }> {
  const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = mod.createNestApplication();
  await app.init();
  return { app, prisma: app.get(PrismaService) };
}

export async function limpiarBase(prisma: PrismaService) {
  await prisma.portabilityDevice.deleteMany();
  await prisma.portabilityRun.deleteMany();
  await prisma.testRun.deleteMany();
  await prisma.yamlFlow.deleteMany();
  await prisma.user.deleteMany();
}
