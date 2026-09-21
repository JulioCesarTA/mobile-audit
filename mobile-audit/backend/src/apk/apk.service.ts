import { Injectable, BadRequestException } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import AdmZip = require('adm-zip');
const AppInfoParser = require('app-info-parser');
import { apkStore, ParsedApk } from './apk-store';

const UPLOAD_DIR = path.join(process.cwd(), 'uploads');

const NOISE_HOST_PATTERNS = [
  /schemas\.android\.com/i,
  /xmlpull\.org/i,
  /www\.w3\.org/i,
  /apache\.org/i,
  /googleapis\.com\/auth/i,
  /github\.com\/flutter\/flutter/i,
  /docs\.flutter\.dev/i,
  /developer\.android\.com/i,
  /issuetracker\.google\.com/i,
  /youtrack\.jetbrains\.com/i,
  /ns\.adobe\.com/i,
  /kotlinlang\.org/i,
  /flutter\.github\.io/i,
  /flutter\.dev/i,
  /api\.flutter\.dev/i,
  /m2\.material\.io/i,
  /m3\.material\.io/i,
  /material\.io/i,
  /developer\.apple\.com/i,
  /(en\.)?wikipedia\.org/i,
  /(www\.)?youtube\.com/i,
  /dart-lang\/sdk/i,
  /android\.googlesource\.com/i,
  /unicode\.org/i,
  /chronotext\.org/i,
  /faculty\.cs\./i,
];

const NOISE_URL_EXTENSIONS = /\.(mp4|png|jpe?g|gif|pdf|txt|html?|md|java|svg)(\)|\]|$)/i;

@Injectable()
export class ApkService {
  constructor() {
    if (!fs.existsSync(UPLOAD_DIR)) {
      fs.mkdirSync(UPLOAD_DIR, { recursive: true });
    }
  }

  async uploadAndParse(file: Express.Multer.File): Promise<ParsedApk> {
    if (!file) {
      throw new BadRequestException('No se recibió ningún archivo.');
    }
    const ext = path.extname(file.originalname).toLowerCase();
    if (ext !== '.apk') {
      throw new BadRequestException('Solo se aceptan archivos .apk por ahora.');
    }

    const id = crypto.randomUUID();
    const filePath = path.join(UPLOAD_DIR, `${id}.apk`);
    fs.writeFileSync(filePath, file.buffer);

    const manifest = await this.parseManifest(filePath);
    const zip = new AdmZip(filePath);
    const architectures = this.extractArchitectures(zip);
    const embeddedUrls = this.extractEmbeddedUrls(zip);

    const parsed: ParsedApk = {
      id,
      filePath,
      originalName: file.originalname,
      sizeBytes: file.buffer.length,
      uploadedAt: new Date().toISOString(),
      manifest,
      architectures,
      embeddedUrls,
    };

    apkStore.set(parsed);
    return parsed;
  }

  private async parseManifest(filePath: string): Promise<Record<string, any>> {
    try {
      const parser = new AppInfoParser(filePath);
      const result = await parser.parse();
      return result;
    } catch (err: any) {
      return { parseError: err?.message || 'No se pudo parsear el AndroidManifest.' };
    }
  }

  private extractArchitectures(zip: AdmZip): string[] {
    const archs = new Set<string>();
    for (const entry of zip.getEntries()) {
      const match = entry.entryName.match(/^lib\/([^/]+)\//);
      if (match) archs.add(match[1]);
    }
    return Array.from(archs);
  }

  private extractEmbeddedUrls(zip: AdmZip): string[] {
    const urlRegex = /https?:\/\/[a-zA-Z0-9.\-_%]+(?::\d+)?(?:\/[a-zA-Z0-9\-._~:/?#[\]@!$&'()*+,;=%]*)?/g;
    const found = new Set<string>();

    const entries = zip.getEntries().sort((a, b) => {
      const aIsKernel = path.basename(a.entryName) === 'kernel_blob.bin' ? 1 : 0;
      const bIsKernel = path.basename(b.entryName) === 'kernel_blob.bin' ? 1 : 0;
      return aIsKernel - bIsKernel;
    });

    for (const entry of entries) {
      const isSharedLib = entry.entryName.endsWith('.so');
      const isAppNativeLib = isSharedLib && path.basename(entry.entryName) === 'libapp.so';
      const isSmallThirdPartyLib = isSharedLib && !isAppNativeLib && entry.header.size < 5 * 1024 * 1024;
      const isFlutterKernelBlob = path.basename(entry.entryName) === 'kernel_blob.bin';

      const isInteresting =
        /^classes\d*\.dex$/.test(path.basename(entry.entryName)) ||
        entry.entryName === 'resources.arsc' ||
        entry.entryName.endsWith('.xml') ||
        entry.entryName.endsWith('.json') ||
        isAppNativeLib ||
        isSmallThirdPartyLib ||
        isFlutterKernelBlob;
      if (!isInteresting) continue;

      let raw: Buffer;
      try {
        raw = entry.getData();
      } catch {
        continue;
      }
      const text = raw.toString('latin1');
      const matches = text.match(urlRegex) || [];
      for (let url of matches) {
        url = url.replace(/[.,;:)\]'"]+$/, '');
        if (url.length < 10 || url.length > 300) continue;
        if (NOISE_HOST_PATTERNS.some((p) => p.test(url))) continue;
        if (NOISE_URL_EXTENSIONS.test(url)) continue;
        found.add(url);
      }
    }
    return Array.from(found).slice(0, 200);
  }

  get(id: string): ParsedApk {
    const item = apkStore.get(id);
    if (item) return item;

    const filePath = path.join(UPLOAD_DIR, `${id}.apk`);
    if (fs.existsSync(filePath)) {
      const stats = fs.statSync(filePath);
      const zip = new AdmZip(filePath);
      const architectures = this.extractArchitectures(zip);
      const embeddedUrls = this.extractEmbeddedUrls(zip);
      let manifest = {};
      try {
        const AppInfoParser = require('app-info-parser');
        const parser = new AppInfoParser(filePath);
        // synchronously or cached if possible
      } catch {}

      const rehydrated: ParsedApk = {
        id,
        filePath,
        originalName: `${id}.apk`,
        sizeBytes: stats.size,
        uploadedAt: stats.mtime.toISOString(),
        manifest,
        architectures,
        embeddedUrls,
      };
      apkStore.set(rehydrated);
      return rehydrated;
    }

    throw new BadRequestException(`No existe un APK analizado con id ${id}. Subilo primero por /apk/upload.`);
  }

  list(): ParsedApk[] {
    return apkStore.list();
  }
}
