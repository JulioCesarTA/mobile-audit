import { Module } from '@nestjs/common';
import { ApkModule } from '../apk/apk.module';
import { FridaController } from './frida.controller';
import { FridaService } from './frida.service';

@Module({
  imports: [ApkModule],
  controllers: [FridaController],
  providers: [FridaService],
})
export class FridaModule {}
