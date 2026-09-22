import { Module } from '@nestjs/common';
import { ApkModule } from '../apk/apk.module';
import { PerformanceModule } from '../performance/performance.module';
import { FunctionalTestController } from './functional-test.controller';
import { FunctionalTestService } from './functional-test.service';

@Module({
  imports: [ApkModule, PerformanceModule],
  controllers: [FunctionalTestController],
  providers: [FunctionalTestService],
})
export class FunctionalTestModule {}
