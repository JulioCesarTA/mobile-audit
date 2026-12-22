import { Module } from '@nestjs/common';
import { ApkModule } from '../apk/apk.module';
import { PerformanceModule } from '../performance/performance.module';
import { AuthModule } from '../auth/auth.module';
import { FunctionalTestController } from './functional-test.controller';
import { FunctionalTestService } from './functional-test.service';

@Module({
  imports: [ApkModule, PerformanceModule, AuthModule],
  controllers: [FunctionalTestController],
  providers: [FunctionalTestService],
})
export class FunctionalTestModule {}
