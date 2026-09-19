import { Module } from '@nestjs/common';
import { ApkModule } from './apk/apk.module';
import { SecurityModule } from './security/security.module';
import { ConnectivityModule } from './connectivity/connectivity.module';
import { PortabilityModule } from './portability/portability.module';
import { MobsfModule } from './mobsf/mobsf.module';
import { FridaModule } from './frida/frida.module';
import { FtlModule } from './firebase-test-lab/ftl.module';
import { PerformanceModule } from './performance/performance.module';
import { LoadTestModule } from './load-test/load-test.module';
import { FunctionalTestModule } from './functional-test/functional-test.module';

@Module({
  imports: [
    ApkModule,
    SecurityModule,
    ConnectivityModule,
    PortabilityModule,
    MobsfModule,
    FridaModule,
    FtlModule,
    PerformanceModule,
    LoadTestModule,
    FunctionalTestModule,
  ],
})
export class AppModule {}
