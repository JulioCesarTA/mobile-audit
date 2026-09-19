import { Injectable, Logger } from '@nestjs/common';
import axios from 'axios';
import * as fs from 'fs';
import FormData = require('form-data');
import { ApkService } from '../apk/apk.service';

const MOBSF_URL = process.env.MOBSF_URL || 'http://localhost:8000';
const MOBSF_API_KEY = process.env.MOBSF_API_KEY || '';

@Injectable()
export class MobsfService {
  private readonly logger = new Logger(MobsfService.name);

  constructor(private readonly apkService: ApkService) {}

  private headers() {
    return { Authorization: MOBSF_API_KEY };
  }

  async status() {
    if (!MOBSF_API_KEY) {
      return {
        available: false,
        message:
          'Falta MOBSF_API_KEY en backend/.env. Levantá MobSF (ver README) y copiá la API Key que imprime en los logs al arrancar.',
      };
    }
    try {
      await axios.get(`${MOBSF_URL}/`, { timeout: 4000 });
      return { available: true, url: MOBSF_URL };
    } catch (err: any) {
      return {
        available: false,
        message: `No se pudo conectar a MobSF en ${MOBSF_URL}: ${err.message}. ¿Está corriendo el contenedor? (docker run ... mobsf)`,
      };
    }
  }

  async scanApk(apkId: string) {
    const st = await this.status();
    if (!st.available) return st;

    const apk = this.apkService.get(apkId);

    // 1. Upload
    const form = new FormData();
    form.append('file', fs.createReadStream(apk.filePath), {
      filename: apk.originalName,
      contentType: 'application/vnd.android.package-archive',
    });

    let uploadRes;
    try {
      uploadRes = await axios.post(`${MOBSF_URL}/api/v1/upload`, form, {
        headers: { ...this.headers(), ...form.getHeaders() },
        maxBodyLength: Infinity,
        maxContentLength: Infinity,
        timeout: 60000,
      });
    } catch (err: any) {
      return { available: true, error: `Fallo al subir a MobSF: ${err.message}` };
    }

    const hash = uploadRes.data?.hash;
    if (!hash) {
      return { available: true, error: 'MobSF no devolvió un hash de análisis.', raw: uploadRes.data };
    }

    // 2. Trigger static scan
    try {
      await axios.post(`${MOBSF_URL}/api/v1/scan`, new URLSearchParams({ hash, re_scan: '0' }), {
        headers: { ...this.headers(), 'Content-Type': 'application/x-www-form-urlencoded' },
        timeout: 180000, // el análisis estático puede tardar 1-2 min en apps grandes
      });
    } catch (err: any) {
      return { available: true, error: `Fallo al escanear en MobSF: ${err.message}`, hash };
    }

    // 3. Fetch the full JSON report and summarize what importa para portabilidad/seguridad
    try {
      const reportRes = await axios.post(
        `${MOBSF_URL}/api/v1/report_json`,
        new URLSearchParams({ hash }),
        { headers: { ...this.headers(), 'Content-Type': 'application/x-www-form-urlencoded' }, timeout: 60000 },
      );
      return { available: true, hash, summary: this.summarize(reportRes.data), full: reportRes.data };
    } catch (err: any) {
      return { available: true, error: `Fallo al obtener el reporte de MobSF: ${err.message}`, hash };
    }
  }

  private summarize(report: any) {
    const appsec = report.appsec || {};
    const appsecFindings = [
      ...(appsec.high || []).map((f: any) => ({ ...f, severity: 'high' })),
      ...(appsec.warning || []).map((f: any) => ({ ...f, severity: 'warning' })),
      ...(appsec.info || []).map((f: any) => ({ ...f, severity: 'info' })),
      ...(appsec.secure || []).map((f: any) => ({ ...f, severity: 'secure' })),
    ];

    return {
      appName: report.app_name,
      packageName: report.package_name,
      minSdk: report.min_sdk,
      targetSdk: report.target_sdk,
      securityScore: appsec.security_score,
      trackers: (report.trackers?.trackers || []).map((t: any) => t.name),
      exportedComponents: report.exported_count,
      permissionsDeclared: Object.keys(report.permissions || {}).length,
      dangerousPermissions: Object.entries(report.permissions || {})
        .filter(([, v]: any) => v.status === 'dangerous')
        .map(([k]) => k),
      hardcodedSecrets: report.secrets || [],
      embeddedUrls: (report.urls || []).map((u: any) => u.url || u).slice(0, 30),
      manifestFindings: (report.manifest_analysis?.manifest_findings || []).map((f: any) => ({
        title: f.title,
        severity: f.severity,
        description: f.description,
      })),
      appsecFindings: appsecFindings.map((f: any) => ({ severity: f.severity, title: f.title, description: f.description })),
      certificateAnalysis: report.certificate_analysis?.certificate_findings,
    };
  }
}
