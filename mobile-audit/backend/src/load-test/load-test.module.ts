import { Module } from '@nestjs/common';
import { ApkModule } from '../apk/apk.module';
import { LoadTestController } from './load-test.controller';
import { LoadTestService } from './load-test.service';

@Module({
  imports: [ApkModule],
  controllers: [LoadTestController],
  providers: [LoadTestService],
})
export class LoadTestModule {}
