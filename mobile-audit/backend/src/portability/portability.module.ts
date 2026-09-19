import { Module } from '@nestjs/common';
import { ApkModule } from '../apk/apk.module';
import { PortabilityController } from './portability.controller';
import { PortabilityService } from './portability.service';

@Module({
  imports: [ApkModule],
  controllers: [PortabilityController],
  providers: [PortabilityService],
})
export class PortabilityModule {}
