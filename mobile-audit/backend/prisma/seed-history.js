const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient();

const FLOW_YAML = `appId: com.mobileaudit.sample
---
- launchApp:
    clearState: true
- tapOn: "Usuario"
- inputText: "admin"
- tapOn: "Contraseña"
- inputText: "1234"
- tapOn: "INGRESAR"
- assertVisible: "Bienvenido, admin"
- tapOn: "CREAR PRODUCTO"
- tapOn: "Nombre del producto"
- inputText: "Mochila"
- tapOn: "Precio"
- inputText: "40"
- tapOn: "GUARDAR"
- assertVisible: "Mochila - $40"
- tapOn: "COMPRAR"
- assertVisible: "Compra confirmada.*"
- tapOn: "VOLVER"
- tapOn: "CERRAR SESIÓN"
- assertVisible: "INGRESAR"
- tapOn: "CREAR CUENTA"
- tapOn: "Nuevo usuario"
- inputText: "cliente1"
- tapOn: "Nueva contraseña"
- inputText: "clave123"
- tapOn: "REGISTRARSE"
- assertVisible: "Bienvenido, cliente1"
- tapOn: "CERRAR SESIÓN"
- assertVisible: "INGRESAR"
- takeScreenshot: flujo-completo-ok
`;

async function main() {
  const user = await prisma.user.findUnique({ where: { email: 'julio@gmail.com' } });
  if (!user) throw new Error('No existe julio@gmail.com, corré antes npm run db:seed');

  const flow = await prisma.yamlFlow.create({
    data: {
      userId: user.id,
      appPackage: 'com.mobileaudit.sample',
      content: FLOW_YAML,
    },
  });

  await prisma.testRun.create({
    data: {
      userId: user.id,
      yamlFlowId: flow.id,
      passed: true,
      summary: 'El flujo de Maestro se completó sin errores y no se detectó ningún crash.',
      startupMs: 618,
      cpuMs: 2421,
      memoryPeakMb: 177.9,
      memoryFinalMb: 61.1,
      batteryBefore: 65,
      batteryAfter: 65,
      jankPercent: 22.5,
    },
  });

  await prisma.testRun.create({
    data: {
      userId: user.id,
      yamlFlowId: flow.id,
      passed: true,
      summary: 'El flujo de Maestro se completó sin errores y no se detectó ningún crash.',
      startupMs: 566,
      cpuMs: 4190,
      memoryPeakMb: 177.3,
      memoryFinalMb: 61,
      batteryBefore: 66,
      batteryAfter: 66,
      jankPercent: 15.2,
    },
  });

  const portRun = await prisma.portabilityRun.create({
    data: {
      userId: user.id,
      yamlFlowId: flow.id,
      awsRunArn: 'arn:aws:devicefarm:us-west-2:948218213765:run:679b91a2-4c11-4424-b902-1085c4d58332/21e4c278-bbc0-481a-aac8-d785202e00f2',
      consoleUrl: 'https://us-west-2.console.aws.amazon.com/devicefarm/home?region=us-west-2#/mobile/projects/679b91a2-4c11-4424-b902-1085c4d58332/runs/21e4c278-bbc0-481a-aac8-d785202e00f2',
    },
  });

  await prisma.portabilityDevice.createMany({
    data: [
      { portabilityRunId: portRun.id, deviceName: 'Google Pixel 11 Pro XL', tier: 'alta', osVersion: '17', result: 'PASSED', deviceMinutes: 1.77 },
      { portabilityRunId: portRun.id, deviceName: 'Google Pixel 8a', tier: 'media', osVersion: '17', result: 'PASSED', deviceMinutes: 1.98 },
      { portabilityRunId: portRun.id, deviceName: 'Google Pixel 6 Pro (Unlocked)', tier: 'baja', osVersion: '17', result: 'PASSED', deviceMinutes: 1.89 },
    ],
  });

  console.log('Historial real cargado para', user.email);
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
