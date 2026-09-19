import { Module } from '@nestjs/common';
import { ApkModule } from '../apk/apk.module';
import { MobsfController } from './mobsf.controller';
import { MobsfService } from './mobsf.service';

@Module({
  imports: [ApkModule],
  controllers: [MobsfController],
  providers: [MobsfService],
})
export class MobsfModule {}
