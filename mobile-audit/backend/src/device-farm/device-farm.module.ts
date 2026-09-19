import { Module } from '@nestjs/common';
import { ApkModule } from '../apk/apk.module';
import { DeviceFarmService } from './device-farm.service';
import { DeviceFarmController } from './device-farm.controller';

@Module({
  imports: [ApkModule],
  providers: [DeviceFarmService],
  controllers: [DeviceFarmController],
})
export class DeviceFarmModule {}
