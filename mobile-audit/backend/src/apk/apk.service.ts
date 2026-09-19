import { Injectable, BadRequestException } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import AdmZip = require('adm-zip');
// app-info-parser no trae tipos oficiales, lo importamos como require.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const AppInfoParser = require('app-info-parser');
import { apkStore, ParsedApk } from './apk-store';

const UPLOAD_DIR = path.join(process.cwd(), 'uploads');

// Dominios que aparecen en casi cualquier APK por los schemas de Android/XML
// y que no aportan valor como "endpoint de backend" a auditar.
const NOISE_HOST_PATTERNS = [
  /schemas\.android\.com/i,
  /xmlpull\.org/i,
  /www\.w3\.org/i,
  /apache\.org/i,
  /googleapis\.com\/auth/i,
  // Ruido típico de apps Flutter/Kotlin: URLs de documentación y trackers de issues que el
  // propio framework/engine deja embebidas en libapp.so o libflutter.so, no son endpoints
  // de la app.
  /github\.com\/flutter\/flutter/i,
  /docs\.flutter\.dev/i,
  /developer\.android\.com/i,
  /issuetracker\.google\.com/i,
  /youtrack\.jetbrains\.com/i,
  /ns\.adobe\.com/i,
  /kotlinlang\.org/i,
  // kernel_blob.bin (Flutter debug) trae los comentarios de documentación de TODO el SDK:
  // enlaces a videos de ejemplo, Wikipedia, Apple/Android/Material docs, papers académicos,
  // etc. Nada de esto es un endpoint de la app.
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

/** Extensiones que casi siempre indican un link de documentación/media, no un endpoint de API. */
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

  /** Detecta arquitecturas nativas soportadas mirando las carpetas lib/<arch>/ dentro del APK. */
  private extractArchitectures(zip: AdmZip): string[] {
    const archs = new Set<string>();
    for (const entry of zip.getEntries()) {
      const match = entry.entryName.match(/^lib\/([^/]+)\//);
      if (match) archs.add(match[1]);
    }
    return Array.from(archs);
  }

  /**
   * Busca URLs embebidas como texto plano dentro del bytecode (classes*.dex), recursos, Y
   * librerías nativas (.so).
   *
   * El escaneo de .so es crítico para apps Flutter/Dart y cualquier app con código nativo
   * (NDK/JNI): el bytecode Java de una app Flutter es solo el wrapper del engine, la lógica
   * real de la app (y las URLs que llama) están compiladas dentro de libapp.so como código
   * nativo ARM/x64, NO en classes.dex. Sin escanear .so, esas apps parecen no tener ningún
   * endpoint, cuando en realidad el escáner simplemente estaba mirando el lugar equivocado.
   * (Este bug se detectó auditando una app Flutter real con este mismo proyecto: ver
   * INFORME_MOBILE_AUDIT.md, sección de hallazgos sobre la propia herramienta.)
   *
   * Esto sirve para descubrir, sin ejecutar la app, contra qué backends probablemente hable
   * (útil para después apuntarle el escáner de SQLi / vulnerabilidades del módulo de seguridad).
   */
  private extractEmbeddedUrls(zip: AdmZip): string[] {
    const urlRegex = /https?:\/\/[a-zA-Z0-9.\-_%]+(?::\d+)?(?:\/[a-zA-Z0-9\-._~:/?#[\]@!$&'()*+,;=%]*)?/g;
    const found = new Set<string>();

    // kernel_blob.bin (código Dart de un build debug) contiene, además del código de la app,
    // TODO el framework de Flutter con sus comentarios de documentación — que están llenos de
    // URLs a YouTube, Wikipedia, Apple/Android docs, videos de ejemplo, etc. Eso no es señal
    // de la app, es ruido del SDK. Lo procesamos último para que las URLs de fuentes más
    // confiables (manifest, dex, .so propio) no queden afuera del límite por culpa del ruido.
    const entries = zip.getEntries().sort((a, b) => {
      const aIsKernel = path.basename(a.entryName) === 'kernel_blob.bin' ? 1 : 0;
      const bIsKernel = path.basename(b.entryName) === 'kernel_blob.bin' ? 1 : 0;
      return aIsKernel - bIsKernel;
    });

    for (const entry of entries) {
      // libapp.so es donde Flutter/Dart compila el código real de la app (AOT/JIT nativo);
      // otras .so (libflutter.so, libskia, libicu, etc.) son el engine genérico, gigantes y
      // sin URLs propias de la app — las excluimos para no escanear decenas de MB al pedo.
      // Para .so de terceros (NDK/JNI) que sí puedan traer algo relevante, permitimos igual
      // las que sean chicas (<5MB), típico de una librería nativa custom y no del engine.
      const isSharedLib = entry.entryName.endsWith('.so');
      const isAppNativeLib = isSharedLib && path.basename(entry.entryName) === 'libapp.so';
      const isSmallThirdPartyLib = isSharedLib && !isAppNativeLib && entry.header.size < 5 * 1024 * 1024;
      // kernel_blob.bin: en un build DEBUG de Flutter, libapp.so es solo un stub y el código
      // Dart real (con sus strings, incluidas las URLs que la app llama) vive acá como
      // bytecode de kernel para el JIT. Solo en builds release/profile ese código termina
      // compilado a nativo dentro de libapp.so.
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
        // Cortar basura de binario o de sintaxis Markdown (links tipo [texto](url)) pegada al
        // final de la URL.
        url = url.replace(/[.,;:)\]'"]+$/, '');
        if (url.length < 10 || url.length > 300) continue;
        if (NOISE_HOST_PATTERNS.some((p) => p.test(url))) continue;
        if (NOISE_URL_EXTENSIONS.test(url)) continue;
        found.add(url);
      }
    }
    return Array.from(found).slice(0, 200); // límite defensivo
  }

  get(id: string): ParsedApk {
    const item = apkStore.get(id);
    if (!item) {
      throw new BadRequestException(`No existe un APK analizado con id ${id}. Subilo primero por /apk/upload.`);
    }
    return item;
  }

  list(): ParsedApk[] {
    return apkStore.list();
  }
}
