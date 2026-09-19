import { Module } from '@nestjs/common';
import { ApkModule } from '../apk/apk.module';
import { SecurityController } from './security.controller';
import { SecurityService } from './security.service';

@Module({
  imports: [ApkModule],
  controllers: [SecurityController],
  providers: [SecurityService],
})
export class SecurityModule {}
