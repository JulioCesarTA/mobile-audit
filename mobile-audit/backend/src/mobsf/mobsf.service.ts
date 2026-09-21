import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import AdmZip = require('adm-zip');
import { ApkService } from '../apk/apk.service';

export interface SecurityFinding {
  id: string;
  title: string;
  severity: 'high' | 'medium' | 'low' | 'info';
  category: string;
  description: string;
  recommendation?: string;
  cwe?: string;
  cvss?: number;
}

export interface PermissionDetail {
  name: string;
  status: 'dangerous' | 'normal' | 'signature';
  info: string;
  description: string;
}

export interface MobSfReport {
  apkId: string;
  appName: string;
  packageName: string;
  versionName: string;
  versionCode: string | number;
  fileSizeMb: number;
  analyzedAt: string;
  engine: 'mobsf_server' | 'native_static_engine';
  engineNotice?: string;
  mobsfHash?: string;

  // Key Statistics & Metrics
  securityScore: number; // 0 - 100
  grade: 'A+' | 'A' | 'B' | 'C' | 'D' | 'F';
  riskLevel: 'BAJO' | 'MEDIO' | 'ALTO' | 'CRÍTICO';

  stats: {
    totalFindings: number;
    high: number;
    medium: number;
    low: number;
    info: number;

    totalPermissions: number;
    dangerousPermissions: number;
    normalPermissions: number;

    totalComponents: number;
    exportedComponents: number;
    activities: { total: number; exported: number };
    services: { total: number; exported: number };
    receivers: { total: number; exported: number };
    providers: { total: number; exported: number };

    secretsCount: number;
    insecureUrlsCount: number;
    trackersCount: number;
  };

  permissions: PermissionDetail[];
  findings: SecurityFinding[];
  components: {
    activities: string[];
    exportedActivities: string[];
    services: string[];
    exportedServices: string[];
    receivers: string[];
    exportedReceivers: string[];
    providers: string[];
    exportedProviders: string[];
  };
  secrets: string[];
  urls: { url: string; isHttp: boolean }[];
  trackers: string[];
}

const DANGEROUS_PERMISSIONS_DB: Record<string, { info: string; desc: string }> = {
  'android.permission.ACCESS_FINE_LOCATION': {
    info: 'Ubicación precisa (GPS)',
    desc: 'Permite a la aplicación acceder a la ubicación precisa del dispositivo mediante satélites GPS.',
  },
  'android.permission.ACCESS_COARSE_LOCATION': {
    info: 'Ubicación aproximada',
    desc: 'Permite acceder a la ubicación estimada a través de antenas celulares y puntos de acceso Wi-Fi.',
  },
  'android.permission.CAMERA': {
    info: 'Cámara de fotos y video',
    desc: 'Permite a la app tomar fotografías y grabar videos sin interacción directa del usuario.',
  },
  'android.permission.RECORD_AUDIO': {
    info: 'Micrófono / Grabación de Audio',
    desc: 'Permite acceder al micrófono del dispositivo para grabar audio en cualquier momento.',
  },
  'android.permission.READ_CONTACTS': {
    info: 'Lectura de contactos',
    desc: 'Permite leer los datos de todos los contactos almacenados en el teléfono.',
  },
  'android.permission.WRITE_CONTACTS': {
    info: 'Modificación de contactos',
    desc: 'Permite modificar o añadir nuevos contactos en el dispositivo.',
  },
  'android.permission.READ_EXTERNAL_STORAGE': {
    info: 'Lectura de almacenamiento externo',
    desc: 'Permite leer fotos, documentos y archivos de la tarjeta SD o almacenamiento compartido.',
  },
  'android.permission.WRITE_EXTERNAL_STORAGE': {
    info: 'Escritura en almacenamiento externo',
    desc: 'Permite guardar o modificar archivos en el almacenamiento compartido.',
  },
  'android.permission.READ_PHONE_STATE': {
    info: 'Estado del teléfono e identidad',
    desc: 'Permite conocer el estado de llamadas, IMEI/número de serie y número telefónico.',
  },
  'android.permission.SEND_SMS': {
    info: 'Envío de mensajes SMS',
    desc: 'Permite enviar mensajes de texto SMS, lo que podría incurrir en costos monetarios.',
  },
  'android.permission.RECEIVE_SMS': {
    info: 'Recepción de mensajes SMS',
    desc: 'Permite interceptar y leer SMS entrantes, como códigos de verificación bancaria 2FA.',
  },
  'android.permission.READ_CALL_LOG': {
    info: 'Registro de llamadas',
    desc: 'Permite leer el historial detallado de llamadas entrantes y salientes.',
  },
  'android.permission.USE_BIOMETRIC': {
    info: 'Autenticación biométrica',
    desc: 'Permite utilizar hardware de huella dactilar o reconocimiento facial.',
  },
};

@Injectable()
export class MobSfService {
  private readonly logger = new Logger(MobSfService.name);
  private readonly mobsfUrl = process.env.MOBSF_URL || 'http://localhost:8000';
  private readonly apiKey = process.env.MOBSF_API_KEY || 'mobile_audit_mobsf_api_key_2026';
  private reportsCache = new Map<string, MobSfReport>();

  constructor(private readonly apkService: ApkService) {}

  async getStatus(): Promise<{ available: boolean; url: string; mode: string; message: string }> {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 2000);
      const res = await fetch(`${this.mobsfUrl}/api/v1/scans`, {
        headers: { Authorization: this.apiKey },
        signal: controller.signal,
      });
      clearTimeout(timeout);
      if (res.ok || res.status === 200 || res.status === 401) {
        return {
          available: true,
          url: this.mobsfUrl,
          mode: 'mobsf_docker',
          message: 'MobSF Server conectado y operativo en ' + this.mobsfUrl,
        };
      }
    } catch {
      // Server down or not starting yet
    }

    return {
      available: false,
      url: this.mobsfUrl,
      mode: 'native_engine_ready',
      message: 'MobSF Docker no está activo. Se usará el motor nativo de auditoría estática con estadísticas completas.',
    };
  }

  async analyzeApk(apkId: string): Promise<MobSfReport> {
    const apk = this.apkService.get(apkId);
    if (!apk) {
      throw new NotFoundException(`APK con ID ${apkId} no encontrado.`);
    }

    const status = await this.getStatus();
    if (status.available) {
      try {
        const mobsfReport = await this.runMobSfContainerScan(apk);
        this.reportsCache.set(apkId, mobsfReport);
        return mobsfReport;
      } catch (err: any) {
        this.logger.warn(`MobSF container scan falló: ${err.message}. Pasando a motor estático nativo.`);
      }
    }

    const fallbackReport = await this.runNativeStaticAnalysis(apk);
    this.reportsCache.set(apkId, fallbackReport);
    return fallbackReport;
  }

  getReport(apkId: string): MobSfReport | undefined {
    return this.reportsCache.get(apkId);
  }

  private async runMobSfContainerScan(apk: any): Promise<MobSfReport> {
    this.logger.log(`Iniciando escaneo en MobSF Server para ${apk.originalName}...`);

    // 1. Upload APK to MobSF
    const fileBuffer = fs.readFileSync(apk.filePath);
    const formData = new FormData();
    const blob = new Blob([fileBuffer], { type: 'application/vnd.android.package-archive' });
    formData.append('file', blob, path.basename(apk.filePath));

    const uploadRes = await fetch(`${this.mobsfUrl}/api/v1/upload`, {
      method: 'POST',
      headers: { Authorization: this.apiKey },
      body: formData,
    });

    if (!uploadRes.ok) {
      const errText = await uploadRes.text();
      throw new Error(`MobSF upload error: ${uploadRes.status} ${errText}`);
    }

    const uploadData: any = await uploadRes.json();
    const hash = uploadData.hash;

    // 2. Trigger Scan
    const scanParams = new URLSearchParams();
    scanParams.append('hash', hash);

    const scanRes = await fetch(`${this.mobsfUrl}/api/v1/scan`, {
      method: 'POST',
      headers: {
        Authorization: this.apiKey,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: scanParams.toString(),
    });

    if (!scanRes.ok) {
      const errText = await scanRes.text();
      throw new Error(`MobSF scan error: ${scanRes.status} ${errText}`);
    }

    const scanData: any = await scanRes.json();
    return this.mapMobSfResponseToReport(apk.id, apk, hash, scanData);
  }

  private mapMobSfResponseToReport(apkId: string, apk: any, hash: string, scanData: any): MobSfReport {
    // MobSF puts official security_score in scanData.appsec.security_score (or fallback scanData.security_score)
    const rawScore = Number(scanData.appsec?.security_score ?? scanData.security_score ?? 75);
    const grade = this.calculateGrade(rawScore);
    const riskLevel = this.calculateRiskLevel(rawScore);

    const findings: SecurityFinding[] = [];
    const seenTitles = new Set<string>();
    let high = 0;
    let medium = 0;
    let low = 0;
    let info = 0;

    // Build lookup of code findings metadata by description or title if available
    const codeFindingsMap = scanData.code_analysis?.findings || scanData.code_analysis || {};
    const metaByDesc = new Map<string, any>();
    if (typeof codeFindingsMap === 'object') {
      for (const [ruleKey, ruleVal] of Object.entries<any>(codeFindingsMap)) {
        if (ruleVal && ruleVal.metadata) {
          const desc = (ruleVal.metadata.description || '').toLowerCase().trim();
          if (desc) metaByDesc.set(desc, ruleVal.metadata);
          metaByDesc.set(ruleKey.toLowerCase().trim(), ruleVal.metadata);
        }
      }
    }

    const addFinding = (
      title: string,
      severity: 'high' | 'medium' | 'low' | 'info',
      category: string,
      description: string,
      cwe?: string,
      cvss?: number,
      recommendation?: string,
    ) => {
      const key = (title || '').toLowerCase().trim();
      if (!key || seenTitles.has(key)) return;
      seenTitles.add(key);

      if (severity === 'high') high++;
      else if (severity === 'medium') medium++;
      else if (severity === 'low') low++;
      else info++;

      findings.push({
        id: `finding-${findings.length + 1}`,
        title: title || 'Hallazgo de seguridad',
        severity,
        category: category || 'General',
        description: description || '',
        cwe,
        cvss: cvss ? Number(cvss) : undefined,
        recommendation,
      });
    };

    // 1. Process MobSF appsec official curated findings (these match the PDF report)
    if (scanData.appsec) {
      const appsec = scanData.appsec;
      const processAppSecList = (list: any[], sev: 'high' | 'medium' | 'low' | 'info') => {
        if (!Array.isArray(list)) return;
        for (const item of list) {
          const normTitle = (item.title || '').toLowerCase().trim();
          const normDesc = (item.description || '').toLowerCase().trim();
          const meta = metaByDesc.get(normTitle) || metaByDesc.get(normDesc);
          const category = item.section
            ? `MobSF ${item.section.charAt(0).toUpperCase() + item.section.slice(1)}`
            : 'Seguridad MobSF';

          addFinding(
            item.title,
            sev,
            category,
            item.description,
            meta?.cwe,
            meta?.cvss ? Number(meta.cvss) : undefined,
          );
        }
      };

      processAppSecList(appsec.critical, 'high');
      processAppSecList(appsec.high, 'high');
      processAppSecList(appsec.warning, 'medium');
      processAppSecList(appsec.medium, 'medium');
      processAppSecList(appsec.low, 'low');
      processAppSecList(appsec.info, 'info');
    }

    // 2. Process Manifest Analysis (supporting both manifest_findings array and direct array)
    const manifestItems = Array.isArray(scanData.manifest_analysis)
      ? scanData.manifest_analysis
      : scanData.manifest_analysis?.manifest_findings || [];

    for (const item of manifestItems) {
      const rawSev = (item.severity || item.stat || 'info').toLowerCase();
      const sev = (rawSev === 'high' || rawSev === 'medium' || rawSev === 'low' ? rawSev : 'info') as
        | 'high'
        | 'medium'
        | 'low'
        | 'info';
      addFinding(
        item.title || item.name || 'Hallazgo en AndroidManifest',
        sev,
        'Manifest Security',
        item.desc || item.description || '',
      );
    }

    // 3. Process Code Analysis
    if (typeof codeFindingsMap === 'object') {
      for (const [ruleKey, ruleVal] of Object.entries<any>(codeFindingsMap)) {
        if (!ruleVal || typeof ruleVal !== 'object' || !ruleVal.metadata) continue;
        const metadata = ruleVal.metadata || {};
        const rawSev = (metadata.severity || 'low').toLowerCase();
        const sev = (rawSev === 'high' || rawSev === 'medium' || rawSev === 'low' ? rawSev : 'info') as
          | 'high'
          | 'medium'
          | 'low'
          | 'info';
        addFinding(
          metadata.description || ruleKey,
          sev,
          'Code Analysis',
          metadata.description || '',
          metadata.cwe,
          metadata.cvss ? Number(metadata.cvss) : undefined,
        );
      }
    }

    // Map permissions
    const permissions: PermissionDetail[] = [];
    let dangerousPerms = 0;
    if (scanData.permissions && typeof scanData.permissions === 'object') {
      for (const [permName, permVal] of Object.entries<any>(scanData.permissions)) {
        const isDangerous = permVal.status === 'dangerous' || !!DANGEROUS_PERMISSIONS_DB[permName];
        if (isDangerous) dangerousPerms++;
        permissions.push({
          name: permName,
          status: isDangerous ? 'dangerous' : 'normal',
          info: permVal.info || DANGEROUS_PERMISSIONS_DB[permName]?.info || 'Permiso estándar',
          description: permVal.description || DANGEROUS_PERMISSIONS_DB[permName]?.desc || 'Sin descripción provista.',
        });
      }
    }

    const exportedCounts = scanData.exported_count || {};
    const activities = scanData.activities || [];
    const exportedActivities = scanData.exported_activities || [];
    const services = scanData.services || [];
    const exportedServices = scanData.exported_services || [];
    const receivers = scanData.receivers || [];
    const exportedReceivers = scanData.exported_receivers || [];
    const providers = scanData.providers || [];
    const exportedProviders = scanData.exported_providers || [];

    const secrets = Array.isArray(scanData.secrets) ? scanData.secrets : [];
    const urls = Array.isArray(scanData.urls)
      ? scanData.urls.map((u: any) => {
          const urlStr = typeof u === 'string' ? u : u.url || '';
          return { url: urlStr, isHttp: urlStr.startsWith('http://') };
        })
      : [];

    const trackers = Array.isArray(scanData.trackers?.trackers)
      ? scanData.trackers.trackers.map((t: any) => t.name || t)
      : Array.isArray(scanData.appsec?.trackers)
      ? scanData.appsec.trackers
      : [];
    const trackersCount = trackers.length || (typeof scanData.appsec?.trackers === 'number' ? scanData.appsec.trackers : 0);

    return {
      apkId,
      appName: scanData.app_name || apk.manifest?.application?.label || apk.originalName,
      packageName: scanData.package_name || apk.manifest?.package || '',
      versionName: scanData.version_name || apk.manifest?.versionName || '1.0',
      versionCode: scanData.version_code || apk.manifest?.versionCode || 1,
      fileSizeMb: Number((apk.sizeBytes / (1024 * 1024)).toFixed(2)),
      analyzedAt: new Date().toISOString(),
      engine: 'mobsf_server',
      mobsfHash: hash,
      securityScore: rawScore,
      grade,
      riskLevel,
      stats: {
        totalFindings: findings.length,
        high,
        medium,
        low,
        info,
        totalPermissions: permissions.length,
        dangerousPermissions: dangerousPerms,
        normalPermissions: permissions.length - dangerousPerms,
        totalComponents: activities.length + services.length + receivers.length + providers.length,
        exportedComponents:
          (exportedCounts.exported_activities || exportedActivities.length) +
          (exportedCounts.exported_services || exportedServices.length) +
          (exportedCounts.exported_receivers || exportedReceivers.length) +
          (exportedCounts.exported_providers || exportedProviders.length),
        activities: { total: activities.length, exported: exportedActivities.length },
        services: { total: services.length, exported: exportedServices.length },
        receivers: { total: receivers.length, exported: exportedReceivers.length },
        providers: { total: providers.length, exported: exportedProviders.length },
        secretsCount: secrets.length,
        insecureUrlsCount: urls.filter((u) => u.isHttp).length,
        trackersCount,
      },
      permissions,
      findings,
      components: {
        activities,
        exportedActivities,
        services,
        exportedServices,
        receivers,
        exportedReceivers,
        providers,
        exportedProviders,
      },
      secrets,
      urls,
      trackers,
    };
  }

  private async runNativeStaticAnalysis(apk: any): Promise<MobSfReport> {
    this.logger.log(`Ejecutando análisis estático nativo para ${apk.originalName}...`);

    let manifest = apk.manifest || {};
    if (!manifest.package) {
      try {
        const AppInfoParser = require('app-info-parser');
        const parser = new AppInfoParser(apk.filePath);
        manifest = await parser.parse();
        apk.manifest = manifest;
      } catch (err: any) {
        this.logger.warn(`No se pudo parsear AndroidManifest completo: ${err.message}`);
      }
    }

    const appInfo = manifest.application || {};
    const manifestPerms: string[] = manifest.usesPermissions || [];
    const zip = new AdmZip(apk.filePath);

    const findings: SecurityFinding[] = [];
    const permissions: PermissionDetail[] = [];
    let dangerousPerms = 0;

    // 1. Permissions Analysis
    for (const p of manifestPerms) {
      const permName = typeof p === 'string' ? p : (p as any)?.name || '';
      if (!permName) continue;
      const isDangerous = !!DANGEROUS_PERMISSIONS_DB[permName];
      if (isDangerous) dangerousPerms++;

      permissions.push({
        name: permName,
        status: isDangerous ? 'dangerous' : 'normal',
        info: DANGEROUS_PERMISSIONS_DB[permName]?.info || 'Permiso estándar de Android',
        description:
          DANGEROUS_PERMISSIONS_DB[permName]?.desc ||
          'Permiso básico de funcionamiento o acceso a red/estado general.',
      });
    }

    // 2. Manifest Findings
    const isDebuggable = appInfo.debuggable === true || appInfo.debuggable === 'true';
    if (isDebuggable) {
      findings.push({
        id: 'flag-debuggable',
        title: 'Aplicación compilada en modo depuración (android:debuggable="true")',
        severity: 'high',
        category: 'Configuración del Manifiesto',
        description:
          'El APK tiene la bandera de depuración activa. Cualquier atacante puede conectar un depurador JDWP vía ADB y ejecutar código arbitrario con los privilegios de la aplicación.',
        recommendation: 'Deshabilita android:debuggable en la compilación de Release.',
        cvss: 7.4,
        cwe: 'CWE-215',
      });
    }

    const allowBackup = appInfo.allowBackup !== false && appInfo.allowBackup !== 'false';
    if (allowBackup) {
      findings.push({
        id: 'flag-allow-backup',
        title: 'Copia de seguridad del sistema habilitada (android:allowBackup="true")',
        severity: 'medium',
        category: 'Almacenamiento y Backup',
        description:
          'Los datos privados de la aplicación pueden ser extraídos conectando el teléfono por USB usando el comando `adb backup`.',
        recommendation: 'Establece android:allowBackup="false" a menos que sea estrictamente necesario.',
        cvss: 5.5,
        cwe: 'CWE-538',
      });
    }

    const usesCleartext =
      appInfo.usesCleartextTraffic === true || appInfo.usesCleartextTraffic === 'true';
    if (usesCleartext) {
      findings.push({
        id: 'flag-cleartext-traffic',
        title: 'Tráfico de red en texto claro permitido (HTTP sin TLS)',
        severity: 'high',
        category: 'Seguridad de Red',
        description:
          'La app permite comunicaciones HTTP no cifradas. Un intermediario en la red (Man-in-the-Middle) puede interceptar o alterar datos sensibles.',
        recommendation: 'Fuerza el uso exclusivo de HTTPS y configura un Network Security Config estricto.',
        cvss: 7.5,
        cwe: 'CWE-319',
      });
    }

    // 3. Components Analysis
    const rawActivities = (appInfo.activities || []).map((a: any) => (typeof a === 'string' ? a : a.name));
    const rawServices = (appInfo.services || []).map((s: any) => (typeof s === 'string' ? s : s.name));
    const rawReceivers = (appInfo.receivers || []).map((r: any) => (typeof r === 'string' ? r : r.name));
    const rawProviders = (appInfo.providers || []).map((p: any) => (typeof p === 'string' ? p : p.name));

    const exportedActivities = (appInfo.activities || [])
      .filter((a: any) => a.exported === true || a.exported === 'true')
      .map((a: any) => a.name);
    const exportedServices = (appInfo.services || [])
      .filter((s: any) => s.exported === true || s.exported === 'true')
      .map((s: any) => s.name);
    const exportedReceivers = (appInfo.receivers || [])
      .filter((r: any) => r.exported === true || r.exported === 'true')
      .map((r: any) => r.name);
    const exportedProviders = (appInfo.providers || [])
      .filter((p: any) => p.exported === true || p.exported === 'true')
      .map((p: any) => p.name);

    if (exportedActivities.length > 1) {
      findings.push({
        id: 'comp-exported-activities',
        title: `${exportedActivities.length} Actividades exportadas sin protección`,
        severity: 'medium',
        category: 'Superficie de Ataque IPC',
        description:
          'Otras apps instaladas en el dispositivo pueden invocar directamente estas actividades sin autorización.',
        recommendation: 'Agrega android:exported="false" a actividades que no deban ser públicas.',
        cvss: 5.0,
        cwe: 'CWE-926',
      });
    }

    // 4. Code & Strings Inspection (DEX & assets)
    const secretsFound = new Set<string>();
    const urlsFound = new Map<string, boolean>();
    const trackersFound = new Set<string>();

    for (const entry of zip.getEntries()) {
      if (entry.entryName.endsWith('.dex') || entry.entryName.startsWith('assets/')) {
        const text = entry.getData().toString('utf-8');

        // Check for hardcoded API keys & secrets
        const apiKeyRegex = /(AIza[0-9A-Za-z-_]{35}|AKIA[0-9A-Z]{16}|bearer\s+[a-zA-Z0-9_\-\.]{20,})/g;
        let match;
        while ((match = apiKeyRegex.exec(text)) !== null) {
          secretsFound.add(match[1]);
        }

        // Check for URLs
        const urlRegex = /https?:\/\/[a-zA-Z0-9.-]+\.[a-zA-Z]{2,6}[a-zA-Z0-9/_.-]*/g;
        while ((match = urlRegex.exec(text)) !== null) {
          const u = match[0];
          if (!u.includes('schemas.android.com') && !u.includes('w3.org')) {
            urlsFound.set(u, u.startsWith('http://'));
          }
        }

        // Check for trackers
        if (text.includes('google-analytics.com') || text.includes('GoogleAnalytics')) {
          trackersFound.add('Google Analytics');
        }
        if (text.includes('facebook.com') || text.includes('FacebookSdk')) {
          trackersFound.add('Facebook Analytics');
        }
        if (text.includes('crashlytics') || text.includes('firebase.crashlytics')) {
          trackersFound.add('Firebase Crashlytics');
        }

        // Check weak crypto
        if (text.includes('MessageDigest.getInstance("MD5"') || text.includes('getInstance("SHA-1"')) {
          if (!findings.some((f) => f.id === 'crypto-weak-hash')) {
            findings.push({
              id: 'crypto-weak-hash',
              title: 'Uso de algoritmos criptográficos débiles (MD5 / SHA-1)',
              severity: 'medium',
              category: 'Criptografía',
              description:
                'Se detectó el uso de funciones hash obsoletas vulnerables a colisiones. No deben usarse para seguridad ni contraseñas.',
              recommendation: 'Migra a SHA-256, SHA-512 o PBKDF2 / Argon2 para passwords.',
              cvss: 5.9,
              cwe: 'CWE-327',
            });
          }
        }
      }
    }

    if (secretsFound.size > 0) {
      findings.push({
        id: 'secrets-hardcoded',
        title: `${secretsFound.size} Llave(s) de API / Token(s) descubiertos en el binario`,
        severity: 'high',
        category: 'Fuga de Credenciales',
        description:
          'Se encontraron credenciales en texto plano dentro del bytecode o assets. Pueden ser extraídas por descompilación.',
        recommendation: 'Usa almacenamiento seguro (Android Keystore / Backend Proxy).',
        cvss: 8.2,
        cwe: 'CWE-798',
      });
    }

    // Insecure HTTP endpoints check
    const insecureUrls = Array.from(urlsFound.entries()).filter(([_, isHttp]) => isHttp);
    if (insecureUrls.length > 0) {
      findings.push({
        id: 'network-http-endpoints',
        title: `${insecureUrls.length} Endpoint(s) HTTP no cifrado(s) embebido(s)`,
        severity: 'medium',
        category: 'Comunicaciones Inseguras',
        description:
          'Se encontraron URLs con protocolo http:// en el código fuente. Toda comunicación debe realizarse bajo TLS (https://).',
        recommendation: 'Actualiza todas las rutas a https://.',
        cvss: 5.3,
        cwe: 'CWE-319',
      });
    }

    // Calculate score
    let score = 100;
    for (const f of findings) {
      if (f.severity === 'high') score -= 15;
      else if (f.severity === 'medium') score -= 8;
      else if (f.severity === 'low') score -= 3;
    }
    score -= dangerousPerms * 2;
    if (score < 10) score = 10;
    if (score > 100) score = 100;

    const highCount = findings.filter((f) => f.severity === 'high').length;
    const mediumCount = findings.filter((f) => f.severity === 'medium').length;
    const lowCount = findings.filter((f) => f.severity === 'low').length;
    const infoCount = findings.filter((f) => f.severity === 'info').length;

    const grade = this.calculateGrade(score);
    const riskLevel = this.calculateRiskLevel(score);

    return {
      apkId: apk.id,
      appName: manifest.package || apk.originalName,
      packageName: manifest.package || 'com.unknown.app',
      versionName: manifest.versionName || '1.0',
      versionCode: manifest.versionCode || 1,
      fileSizeMb: Number((apk.sizeBytes / (1024 * 1024)).toFixed(2)),
      analyzedAt: new Date().toISOString(),
      engine: 'native_static_engine',
      engineNotice:
        'Análisis realizado con el motor de auditoría estática integrado de Mobile Audit. (Para escaneo profundo con descompilación de bytecode completo, inicia el contenedor MobSF vía Docker).',
      securityScore: score,
      grade,
      riskLevel,
      stats: {
        totalFindings: findings.length,
        high: highCount,
        medium: mediumCount,
        low: lowCount,
        info: infoCount,
        totalPermissions: permissions.length,
        dangerousPermissions: dangerousPerms,
        normalPermissions: permissions.length - dangerousPerms,
        totalComponents:
          rawActivities.length + rawServices.length + rawReceivers.length + rawProviders.length,
        exportedComponents:
          exportedActivities.length +
          exportedServices.length +
          exportedReceivers.length +
          exportedProviders.length,
        activities: { total: rawActivities.length, exported: exportedActivities.length },
        services: { total: rawServices.length, exported: exportedServices.length },
        receivers: { total: rawReceivers.length, exported: exportedReceivers.length },
        providers: { total: rawProviders.length, exported: exportedProviders.length },
        secretsCount: secretsFound.size,
        insecureUrlsCount: insecureUrls.length,
        trackersCount: trackersFound.size,
      },
      permissions,
      findings,
      components: {
        activities: rawActivities,
        exportedActivities,
        services: rawServices,
        exportedServices,
        receivers: rawReceivers,
        exportedReceivers,
        providers: rawProviders,
        exportedProviders,
      },
      secrets: Array.from(secretsFound),
      urls: Array.from(urlsFound.entries()).map(([url, isHttp]) => ({ url, isHttp })),
      trackers: Array.from(trackersFound),
    };
  }

  async getPdfBuffer(apkId: string): Promise<{ buffer: Buffer; contentType: string; filename: string }> {
    const report = this.reportsCache.get(apkId) || (await this.analyzeApk(apkId));

    // If MobSF generated the report, fetch the official MobSF PDF
    if (report.engine === 'mobsf_server' && report.mobsfHash) {
      try {
        const body = new URLSearchParams({ hash: report.mobsfHash });
        const res = await fetch(`${this.mobsfUrl}/api/v1/download_pdf`, {
          method: 'POST',
          headers: {
            Authorization: this.apiKey,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: body.toString(),
        });
        if (res.ok) {
          const arrayBuf = await res.arrayBuffer();
          return {
            buffer: Buffer.from(arrayBuf),
            contentType: 'application/pdf',
            filename: `mobsf-security-report-${report.packageName}.pdf`,
          };
        }
      } catch (err: any) {
        this.logger.warn(`Error al descargar PDF de MobSF: ${err.message}. Generando reporte HTML/PDF.`);
      }
    }

    // Generate clean printable HTML report (which opens print dialog / saves as PDF)
    const html = this.generatePrintableHtmlReport(report);
    return {
      buffer: Buffer.from(html, 'utf-8'),
      contentType: 'text/html',
      filename: `mobsf-report-${report.packageName}.html`,
    };
  }

  generateMarkdown(report: MobSfReport): string {
    return `# Reporte de Análisis Estático de Seguridad — Mobile Audit (MobSF)

**Aplicación:** ${report.appName} (\`${report.packageName}\`)  
**Versión:** ${report.versionName} (Build ${report.versionCode})  
**Tamaño:** ${report.fileSizeMb} MB  
**Fecha de Análisis:** ${new Date(report.analyzedAt).toLocaleString()}  
**Motor:** ${report.engine === 'mobsf_server' ? 'MobSF Server (Docker)' : 'Motor Estático Nativo Mobile Audit'}  

---

## 🛡️ Resumen Ejecutivo de Seguridad

- **Puntuación de Seguridad:** **${report.securityScore} / 100** (Calificación: **${report.grade}**)
- **Nivel de Riesgo Global:** **${report.riskLevel}**
- **Total de Hallazgos:** ${report.stats.totalFindings}
  - 🔴 **Altas / Críticas:** ${report.stats.high}
  - 🟠 **Medias:** ${report.stats.medium}
  - 🟡 **Bajas:** ${report.stats.low}
  - 🔵 **Informativas:** ${report.stats.info}

---

## 📊 Métricas Clave

| Métrica | Valor | Estado |
|---|---|---|
| Permisos Peligrosos | ${report.stats.dangerousPermissions} / ${report.stats.totalPermissions} | ${report.stats.dangerousPermissions > 3 ? '⚠️ Alto' : '✅ Normal'} |
| Componentes Exportados | ${report.stats.exportedComponents} / ${report.stats.totalComponents} | ${report.stats.exportedComponents > 2 ? '⚠️ Riesgo IPC' : '✅ Normal'} |
| Secretos / Tokens descubiertos | ${report.stats.secretsCount} | ${report.stats.secretsCount > 0 ? '🔴 Crítico' : '✅ Seguro'} |
| URLs Inseguras (HTTP) | ${report.stats.insecureUrlsCount} | ${report.stats.insecureUrlsCount > 0 ? '🟠 Advertencia' : '✅ Seguro'} |
| Trackers de Terceros | ${report.stats.trackersCount} | ℹ️ Informativo |

---

## 🚨 Hallazgos y Vulnerabilidades

${report.findings.map((f, i) => `### ${i + 1}. [${f.severity.toUpperCase()}] ${f.title}
- **Categoría:** ${f.category}
- **Descripción:** ${f.description}
${f.recommendation ? `- **Recomendación:** ${f.recommendation}` : ''}
${f.cvss ? `- **CVSS:** ${f.cvss}` : ''}
`).join('\n')}

---

## 🔒 Permisos Declarados

${report.permissions.map((p) => `- \`${p.name}\` (**${p.status.toUpperCase()}**): ${p.info} — ${p.description}`).join('\n')}

---
*Generado automáticamente por Mobile Audit v2.0*
`;
  }

  private generatePrintableHtmlReport(report: MobSfReport): string {
    return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <title>Reporte de Seguridad MobSF — ${report.packageName}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; margin: 40px; color: #1e293b; line-height: 1.5; }
    h1 { color: #0f172a; margin-bottom: 4px; }
    .header { border-bottom: 2px solid #e2e8f0; padding-bottom: 16px; margin-bottom: 24px; }
    .score-box { background: #0f172a; color: #fff; padding: 20px; border-radius: 12px; margin-bottom: 24px; display: flex; justify-content: space-between; align-items: center; }
    .score { font-size: 42px; font-weight: 800; color: #38bdf8; }
    .grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin-bottom: 24px; }
    .stat { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px; text-align: center; }
    .stat-val { font-size: 20px; font-weight: 700; color: #0f172a; }
    .stat-label { font-size: 11px; text-transform: uppercase; color: #64748b; margin-top: 4px; }
    .finding { border-left: 4px solid #94a3b8; padding: 10px 14px; background: #f8fafc; margin-bottom: 10px; border-radius: 0 8px 8px 0; }
    .finding.high { border-left-color: #ef4444; background: #fef2f2; }
    .finding.medium { border-left-color: #f59e0b; background: #fffbeb; }
    .finding.low { border-left-color: #3b82f6; background: #eff6ff; }
    .badge { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 700; text-transform: uppercase; }
    .badge.high { background: #fee2e2; color: #b91c1c; }
    .badge.medium { background: #fef3c7; color: #b45309; }
    .badge.low { background: #dbeafe; color: #1d4ed8; }
    @media print { body { margin: 20px; } button { display: none; } }
  </style>
</head>
<body>
  <div style="text-align: right; margin-bottom: 12px;">
    <button onclick="window.print()" style="padding: 8px 16px; background: #0284c7; color: #fff; border: none; border-radius: 6px; cursor: pointer; font-weight: 600;">
      Imprimir / Guardar como PDF
    </button>
  </div>
  <div class="header">
    <h1>Reporte de Auditoría Estática de Seguridad (MobSF)</h1>
    <p style="color: #64748b; margin: 0;">App: <strong>${report.appName}</strong> (${report.packageName}) • Versión: ${report.versionName}</p>
    <p style="color: #64748b; font-size: 12px; margin-top: 4px;">Fecha: ${new Date(report.analyzedAt).toLocaleString()} • Motor: ${report.engine === 'mobsf_server' ? 'MobSF Server (Docker)' : 'Motor Estático Nativo'}</p>
  </div>

  <div class="score-box">
    <div>
      <div style="font-size: 13px; text-transform: uppercase; letter-spacing: 1px; color: #94a3b8;">Índice de Seguridad MobSF</div>
      <div class="score">${report.securityScore} / 100</div>
      <div style="font-size: 13px; color: #cbd5e1;">Riesgo Global: <strong>${report.riskLevel}</strong> (Grado ${report.grade})</div>
    </div>
    <div style="text-align: right; font-size: 13px; color: #cbd5e1;">
      Total Hallazgos: <strong>${report.stats.totalFindings}</strong><br>
      Permisos Peligrosos: <strong>${report.stats.dangerousPermissions}</strong>
    </div>
  </div>

  <div class="grid">
    <div class="stat"><div class="stat-val" style="color: #ef4444;">${report.stats.high}</div><div class="stat-label">Altas / Críticas</div></div>
    <div class="stat"><div class="stat-val" style="color: #f59e0b;">${report.stats.medium}</div><div class="stat-label">Medias</div></div>
    <div class="stat"><div class="stat-val" style="color: #3b82f6;">${report.stats.low}</div><div class="stat-label">Bajas</div></div>
    <div class="stat"><div class="stat-val" style="color: #64748b;">${report.stats.info}</div><div class="stat-label">Informativas</div></div>
  </div>

  <h2>Vulnerabilidades y Hallazgos</h2>
  ${report.findings.map((f) => `
    <div class="finding ${f.severity}">
      <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px;">
        <strong>${f.title}</strong>
        <span class="badge ${f.severity}">${f.severity}</span>
      </div>
      <div style="font-size: 13px; color: #475569;">${f.description}</div>
      ${f.recommendation ? `<div style="font-size: 12px; color: #0284c7; margin-top: 4px;">💡 <em>Recomendación:</em> ${f.recommendation}</div>` : ''}
    </div>
  `).join('')}

  <h2 style="margin-top: 28px;">Permisos Analizados (${report.permissions.length})</h2>
  <ul>
    ${report.permissions.map((p) => `
      <li style="margin-bottom: 6px; font-size: 13px;">
        <code>${p.name}</code> ${p.status === 'dangerous' ? '<strong style="color: #ef4444;">[PELIGROSO]</strong>' : ''} — ${p.info}
      </li>
    `).join('')}
  </ul>
</body>
</html>`;
  }

  private calculateGrade(score: number): 'A+' | 'A' | 'B' | 'C' | 'D' | 'F' {
    if (score >= 90) return 'A+';
    if (score >= 80) return 'A';
    if (score >= 70) return 'B';
    if (score >= 60) return 'C';
    if (score >= 50) return 'D';
    return 'F';
  }

  private calculateRiskLevel(score: number): 'BAJO' | 'MEDIO' | 'ALTO' | 'CRÍTICO' {
    if (score >= 80) return 'BAJO';
    if (score >= 65) return 'MEDIO';
    if (score >= 45) return 'ALTO';
    return 'CRÍTICO';
  }
}
