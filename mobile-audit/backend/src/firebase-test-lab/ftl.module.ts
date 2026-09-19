import { Module } from '@nestjs/common';
import { ApkModule } from '../apk/apk.module';
import { FtlController } from './ftl.controller';
import { FtlService } from './ftl.service';

@Module({
  imports: [ApkModule],
  controllers: [FtlController],
  providers: [FtlService],
})
export class FtlModule {}
