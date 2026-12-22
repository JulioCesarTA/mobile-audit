import { Module } from '@nestjs/common';
import { ApkModule } from './apk/apk.module';
import { PerformanceModule } from './performance/performance.module';
import { FunctionalTestModule } from './functional-test/functional-test.module';
import { DeviceFarmModule } from './device-farm/device-farm.module';
import { PrismaModule } from './prisma/prisma.module';
import { AuthModule } from './auth/auth.module';
import { ReportsModule } from './reports/reports.module';
import { MobSfModule } from './mobsf/mobsf.module';
import { HistoryModule } from './history/history.module';

@Module({
  imports: [PrismaModule, HistoryModule, AuthModule, ReportsModule, ApkModule, PerformanceModule, FunctionalTestModule, DeviceFarmModule, MobSfModule],
})
export class AppModule {}

