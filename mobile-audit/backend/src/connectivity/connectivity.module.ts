import { Module } from '@nestjs/common';
import { ApkModule } from '../apk/apk.module';
import { ConnectivityController } from './connectivity.controller';
import { ConnectivityService } from './connectivity.service';

@Module({
  imports: [ApkModule],
  controllers: [ConnectivityController],
  providers: [ConnectivityService],
})
export class ConnectivityModule {}
