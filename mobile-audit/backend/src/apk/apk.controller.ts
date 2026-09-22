import {
  Controller,
  Post,
  Get,
  Param,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApkService } from './apk.service';

@Controller('apk')
export class ApkController {
  constructor(private readonly apkService: ApkService) {}

  @Post('upload')
  @UseInterceptors(FileInterceptor('file'))
  async upload(@UploadedFile() file: Express.Multer.File) {
    const parsed = await this.apkService.uploadAndParse(file);
    return {
      id: parsed.id,
      originalName: parsed.originalName,
      sizeBytes: parsed.sizeBytes,
      uploadedAt: parsed.uploadedAt,
      architectures: parsed.architectures,
      embeddedUrlsCount: parsed.embeddedUrls.length,
      embeddedUrls: parsed.embeddedUrls,
      manifestSummary: this.summarizeManifest(parsed.manifest),
    };
  }
 
  @Get()
  list() {
    return this.apkService.list().map((p) => ({
      id: p.id,
      originalName: p.originalName,
      uploadedAt: p.uploadedAt,
    }));
  }

  @Get(':id')
  getOne(@Param('id') id: string) {
    return this.apkService.get(id);
  }

  private summarizeManifest(manifest: Record<string, any>) {
    if (!manifest || manifest.parseError) {
      return { error: manifest?.parseError || 'Manifest no disponible' };
    }
    return {
      package: manifest.package,
      versionName: manifest.versionName,
      versionCode: manifest.versionCode,
      label: manifest.label,
      usesPermissions: manifest.usesPermissions || [],
      usesFeatures: manifest.usesFeatures || [],
      minSdkVersion: manifest?.usesSdk?.minSdkVersion,
      targetSdkVersion: manifest?.usesSdk?.targetSdkVersion,
    };
  }
}
