import { Injectable, Logger } from '@nestjs/common';
import axios from 'axios';
import { exec } from 'child_process';
import { promisify } from 'util';
import { ApkService } from '../apk/apk.service';

const execAsync = promisify(exec);

// Firmas de error de bases de datos: si aparecen en la respuesta tras inyectar un payload,
// es una fuerte señal de SQL injection basada en errores.
const DB_ERROR_SIGNATURES: RegExp[] = [
  /sql syntax.*mysql/i,
  /warning.*mysql_/i,
  /unclosed quotation mark after the character string/i,
  /quoted string not properly terminated/i,
  /microsoft ole db provider for sql server/i,
  /odbc sql server driver/i,
  /sqlite3?\.(operationalerror|error)/i,
  /sqlite_error/i,
  /postgresql.*error/i,
  /pg_query\(\)/i,
  /ora-\d{5}/i,
  /oracle error/i,
  /syntax error at or near/i,
  /supplied argument is not a valid mysql/i,
];

const ERROR_BASED_PAYLOADS = ["'", "''", '"', "' OR '1'='1", '" OR "1"="1', "'; --", "' OR 1=1--", '`'];
const XSS_MARKER = '<svc_marker_xss_test>';

interface EndpointFinding {
  type: string;
  severity: 'info' | 'low' | 'medium' | 'high';
  detail: string;
  evidenceUrl?: string;
}

interface UrlScanResult {
  url: string;
  reachable: boolean;
  status?: number;
  missingHeaders: string[];
  findings: EndpointFinding[];
  error?: string;
}

@Injectable()
export class SecurityService {
  private readonly logger = new Logger(SecurityService.name);

  constructor(private readonly apkService: ApkService) {}

  async scanApk(apkId: string) {
    const apk = this.apkService.get(apkId);
    const urls = apk.embeddedUrls.slice(0, 15); // limitar cantidad para no demorar/abusar
    const results = await Promise.all(urls.map((u) => this.scanUrl(u)));
    return this.buildSummary(apkId, results);
  }

  async scanUrls(urls: string[]) {
    const results = await Promise.all(urls.slice(0, 15).map((u) => this.scanUrl(u)));
    return this.buildSummary(null, results);
  }

  private buildSummary(apkId: string | null, results: UrlScanResult[]) {
    const totalFindings = results.reduce((acc, r) => acc + r.findings.length, 0);
    const highSeverity = results.reduce(
      (acc, r) => acc + r.findings.filter((f) => f.severity === 'high').length,
      0,
    );
    return {
      apkId,
      scannedUrls: results.length,
      totalFindings,
      highSeverity,
      results,
    };
  }

  private async scanUrl(rawUrl: string): Promise<UrlScanResult> {
    let urlObj: URL;
    try {
      urlObj = new URL(rawUrl);
    } catch {
      return { url: rawUrl, reachable: false, missingHeaders: [], findings: [], error: 'URL malformada' };
    }

    const findings: EndpointFinding[] = [];
    let baseRes;
    try {
      baseRes = await axios.get(rawUrl, { timeout: 8000, validateStatus: () => true });
    } catch (err: any) {
      return { url: rawUrl, reachable: false, missingHeaders: [], findings: [], error: err.message };
    }

    // 1. Headers de seguridad
    const missingHeaders = this.checkSecurityHeaders(baseRes.headers);
    for (const h of missingHeaders) {
      findings.push({
        type: 'missing-security-header',
        severity: h === 'Strict-Transport-Security' && urlObj.protocol === 'https:' ? 'medium' : 'low',
        detail: `Falta el header de seguridad "${h}".`,
      });
    }

    if (urlObj.protocol === 'http:') {
      findings.push({
        type: 'insecure-transport',
        severity: 'high',
        detail: 'El endpoint usa HTTP sin cifrar: cualquiera en la misma red WiFi puede interceptar los datos.',
      });
    }

    // 2. SQL injection sobre cada parámetro de la query string
    const params = Array.from(urlObj.searchParams.keys());
    for (const param of params) {
      const sqliFinding = await this.testSqliOnParam(urlObj, param);
      if (sqliFinding) findings.push(sqliFinding);

      const xssFinding = await this.testReflectedXssOnParam(urlObj, param);
      if (xssFinding) findings.push(xssFinding);
    }

    if (params.length === 0) {
      findings.push({
        type: 'info',
        severity: 'info',
        detail: 'La URL no tiene parámetros de query visibles; si el endpoint recibe datos por body (POST JSON), hay que probarlo aparte con Postman/sqlmap apuntando al endpoint real.',
      });
    }

    return {
      url: rawUrl,
      reachable: true,
      status: baseRes.status,
      missingHeaders,
      findings,
    };
  }

  private checkSecurityHeaders(headers: Record<string, any>): string[] {
    const required = [
      'strict-transport-security',
      'x-content-type-options',
      'x-frame-options',
      'content-security-policy',
    ];
    const present = new Set(Object.keys(headers).map((h) => h.toLowerCase()));
    return required.filter((h) => !present.has(h)).map((h) => this.toHeaderCase(h));
  }

  private toHeaderCase(h: string): string {
    return h
      .split('-')
      .map((p) => p[0].toUpperCase() + p.slice(1))
      .join('-');
  }

  /** SQLi basada en errores + heurística booleana simple, sin depender de sqlmap. */
  private async testSqliOnParam(urlObj: URL, param: string): Promise<EndpointFinding | null> {
    const originalValue = urlObj.searchParams.get(param) || '1';

    // Error-based
    for (const payload of ERROR_BASED_PAYLOADS) {
      const testUrl = new URL(urlObj.toString());
      testUrl.searchParams.set(param, originalValue + payload);
      try {
        const res = await axios.get(testUrl.toString(), { timeout: 8000, validateStatus: () => true });
        const body = typeof res.data === 'string' ? res.data : JSON.stringify(res.data);
        if (DB_ERROR_SIGNATURES.some((sig) => sig.test(body))) {
          return {
            type: 'sql-injection-error-based',
            severity: 'high',
            detail: `El parámetro "${param}" refleja un error de base de datos al inyectar "${payload}". Fuerte indicio de SQL injection.`,
            evidenceUrl: testUrl.toString(),
          };
        }
      } catch {
        // request fallida con ese payload: no es evidencia, seguimos probando
      }
    }

    // Boolean-based (blind): comparamos condición verdadera vs falsa
    try {
      const trueUrl = new URL(urlObj.toString());
      trueUrl.searchParams.set(param, `${originalValue}' AND '1'='1`);
      const falseUrl = new URL(urlObj.toString());
      falseUrl.searchParams.set(param, `${originalValue}' AND '1'='2`);

      const [trueRes, falseRes] = await Promise.all([
        axios.get(trueUrl.toString(), { timeout: 8000, validateStatus: () => true }),
        axios.get(falseUrl.toString(), { timeout: 8000, validateStatus: () => true }),
      ]);

      const trueBody = typeof trueRes.data === 'string' ? trueRes.data : JSON.stringify(trueRes.data);
      const falseBody = typeof falseRes.data === 'string' ? falseRes.data : JSON.stringify(falseRes.data);

      const lengthDiff = Math.abs(trueBody.length - falseBody.length);
      const statusDiffers = trueRes.status !== falseRes.status;

      if (statusDiffers || lengthDiff > Math.max(20, trueBody.length * 0.15)) {
        return {
          type: 'sql-injection-boolean-blind-suspected',
          severity: 'medium',
          detail: `El parámetro "${param}" produce respuestas distintas entre una condición SQL verdadera y una falsa (status ${trueRes.status} vs ${falseRes.status}, diferencia de ${lengthDiff} caracteres). Posible SQL injection ciega; confirmar manualmente con sqlmap.`,
          evidenceUrl: trueUrl.toString(),
        };
      }
    } catch {
      // no concluyente
    }

    return null;
  }

  private async testReflectedXssOnParam(urlObj: URL, param: string): Promise<EndpointFinding | null> {
    const testUrl = new URL(urlObj.toString());
    testUrl.searchParams.set(param, XSS_MARKER);
    try {
      const res = await axios.get(testUrl.toString(), { timeout: 8000, validateStatus: () => true });
      const body = typeof res.data === 'string' ? res.data : JSON.stringify(res.data);
      if (body.includes(XSS_MARKER)) {
        return {
          type: 'reflected-xss-suspected',
          severity: 'high',
          detail: `El parámetro "${param}" refleja el valor enviado sin escapar en la respuesta. Posible Cross-Site Scripting reflejado.`,
          evidenceUrl: testUrl.toString(),
        };
      }
    } catch {
      // ignorar
    }
    return null;
  }

  /**
   * Integración opcional con herramientas externas ya hechas (Nuclei / sqlmap) si están
   * instaladas en el sistema y en el PATH. Si no están, avisa en vez de fallar.
   */
  async runNuclei(targetUrl: string) {
    try {
      await execAsync('nuclei -version');
    } catch {
      return {
        available: false,
        message:
          'Nuclei no está instalado. Instalalo desde https://github.com/projectdiscovery/nuclei para sumar miles de plantillas de vulnerabilidades conocidas al escaneo.',
      };
    }
    try {
      const { stdout } = await execAsync(`nuclei -u ${JSON.stringify(targetUrl)} -jsonl -silent`, {
        timeout: 120000,
      });
      return { available: true, raw: stdout };
    } catch (err: any) {
      return { available: true, error: err.message };
    }
  }

  async runSqlmap(targetUrl: string) {
    try {
      await execAsync('sqlmap --version');
    } catch {
      return {
        available: false,
        message:
          'sqlmap no está instalado. Instalalo desde https://github.com/sqlmapproject/sqlmap para confirmar y explotar SQLi con mayor profundidad que el escáner integrado.',
      };
    }
    try {
      const { stdout } = await execAsync(
        `sqlmap -u ${JSON.stringify(targetUrl)} --batch --level=2 --risk=1`,
        { timeout: 180000 },
      );
      return { available: true, raw: stdout };
    } catch (err: any) {
      return { available: true, error: err.message };
    }
  }
}
