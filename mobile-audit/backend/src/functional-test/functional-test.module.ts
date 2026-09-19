import { Module } from '@nestjs/common';
import { ApkModule } from '../apk/apk.module';
import { FunctionalTestController } from './functional-test.controller';
import { FunctionalTestService } from './functional-test.service';

@Module({
  imports: [ApkModule],
  controllers: [FunctionalTestController],
  providers: [FunctionalTestService],
})
export class FunctionalTestModule {}
