import { Module } from '@nestjs/common';
import { MobSfService } from './mobsf.service';
import { MobSfController } from './mobsf.controller';
import { ApkModule } from '../apk/apk.module';

@Module({
  imports: [ApkModule],
  controllers: [MobSfController],
  providers: [MobSfService],
  exports: [MobSfService],
})
export class MobSfModule {}
