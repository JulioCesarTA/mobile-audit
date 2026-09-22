const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient();

function randomDateInYear(year) {
  const start = new Date(`${year}-01-01T00:00:00Z`).getTime();
  const end = new Date(`${year}-12-31T23:59:59Z`).getTime();
  return new Date(start + Math.random() * (end - start));
}

function randomBetween(min, max) {
  return Math.round(min + Math.random() * (max - min));
}

const SUMMARIES_OK = [
  'El flujo de Maestro se completó sin errores y no se detectó ningún crash.',
  'Se completó la creación de un producto y el logout correctamente.',
  'Login, compra y cierre de sesión completados sin errores.',
];
const SUMMARIES_FAIL = [
  'El flujo de Maestro no se completó (algún paso falló o no encontró lo que buscaba en pantalla).',
  'Se encontró un stack trace de crash durante o después del flujo.',
];

const YEARS = [
  { year: 2024, count: 25 },
  { year: 2025, count: 30 },
  { year: 2026, count: 45 },
];

async function main() {
  const user = await prisma.user.findUnique({ where: { email: 'julio@gmail.com' } });
  if (!user) throw new Error('No existe julio@gmail.com, corré antes npm run db:seed');

  let flow = await prisma.yamlFlow.findFirst({ where: { userId: user.id } });
  if (!flow) {
    flow = await prisma.yamlFlow.create({
      data: {
        userId: user.id,
        appPackage: 'com.mobileaudit.sample',
        content: 'appId: com.mobileaudit.sample\n---\n- launchApp\n- waitForAnimationToEnd\n- takeScreenshot: mobile-audit-default\n',
      },
    });
  }

  const rows = [];
  for (const { year, count } of YEARS) {
    for (let i = 0; i < count; i++) {
      const passed = Math.random() < 0.85;
      const batteryBefore = randomBetween(35, 100);
      rows.push({
        userId: user.id,
        yamlFlowId: flow.id,
        passed,
        summary: passed ? SUMMARIES_OK[randomBetween(0, SUMMARIES_OK.length - 1)] : SUMMARIES_FAIL[randomBetween(0, SUMMARIES_FAIL.length - 1)],
        startupMs: randomBetween(400, 950),
        cpuMs: randomBetween(800, 30000),
        memoryPeakMb: randomBetween(140, 220),
        memoryFinalMb: randomBetween(35, 85),
        batteryBefore,
        batteryAfter: Math.max(0, batteryBefore - randomBetween(-2, 3)),
        jankPercent: randomBetween(3, 45),
        createdAt: randomDateInYear(year),
      });
    }
  }

  await prisma.testRun.createMany({ data: rows });

  console.log(`Cargadas ${rows.length} pruebas para ${user.email}: 2024=25, 2025=30, 2026=45`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
