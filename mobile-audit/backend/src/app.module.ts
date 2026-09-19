import { Module } from '@nestjs/common';
import { ApkModule } from './apk/apk.module';
import { PortabilityModule } from './portability/portability.module';
import { PerformanceModule } from './performance/performance.module';
import { FunctionalTestModule } from './functional-test/functional-test.module';
import { DeviceFarmModule } from './device-farm/device-farm.module';

@Module({
  imports: [ApkModule, PortabilityModule, PerformanceModule, FunctionalTestModule, DeviceFarmModule],
})
export class AppModule {}
