import { Module } from '@nestjs/common';
import { ApkModule } from '../apk/apk.module';
import { AuthModule } from '../auth/auth.module';
import { DeviceFarmService } from './device-farm.service';
import { DeviceFarmController } from './device-farm.controller';

@Module({
  imports: [ApkModule, AuthModule],
  providers: [DeviceFarmService],
  controllers: [DeviceFarmController],
})
export class DeviceFarmModule {}
