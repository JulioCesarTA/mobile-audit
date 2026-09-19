import { Module } from '@nestjs/common';
import { ApkModule } from './apk/apk.module';
import { PortabilityModule } from './portability/portability.module';
import { PerformanceModule } from './performance/performance.module';
import { FunctionalTestModule } from './functional-test/functional-test.module';

@Module({
  imports: [ApkModule, PortabilityModule, PerformanceModule, FunctionalTestModule],
})
export class AppModule {}
