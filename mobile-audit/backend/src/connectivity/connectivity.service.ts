import { Injectable, Logger } from '@nestjs/common';
import * as dns from 'dns';
import * as net from 'net';
import * as tls from 'tls';
import axios from 'axios';
import { exec } from 'child_process';
import { promisify } from 'util';
import { ApkService } from '../apk/apk.service';

const execAsync = promisify(exec);
const dnsLookup = promisify(dns.lookup);

interface HostReport {
  url: string;
  host: string;
  protocol: string;
  dnsMs?: number;
  tcpConnectMs?: number;
  tlsHandshakeMs?: number;
  httpMs?: number;
  httpStatus?: number;
  reachable: boolean;
  insecureProtocol: boolean;
  error?: string;
}

@Injectable()
export class ConnectivityService {
  private readonly logger = new Logger(ConnectivityService.name);

  constructor(private readonly apkService: ApkService) {}

  /** Analiza conectividad para todas las URLs embebidas encontradas en el APK. */
  async analyzeApk(apkId: string) {
    const apk = this.apkService.get(apkId);
    const urls = apk.embeddedUrls.slice(0, 25); // límite para no demorar demasiado
    const reports = await Promise.all(urls.map((u) => this.checkUrl(u)));
    return this.buildSummary(apkId, reports);
  }

  /** Analiza conectividad para una lista de URLs pasada manualmente (sin depender de un APK). */
  async analyzeUrls(urls: string[]) {
    const reports = await Promise.all(urls.slice(0, 25).map((u) => this.checkUrl(u)));
    return this.buildSummary(null, reports);
  }

  private buildSummary(apkId: string | null, reports: HostReport[]) {
    const reachable = reports.filter((r) => r.reachable).length;
    const insecure = reports.filter((r) => r.insecureProtocol).length;
    return {
      apkId,
      totalUrls: reports.length,
      reachable,
      unreachable: reports.length - reachable,
      insecureHttp: insecure,
      recommendation:
        insecure > 0
          ? 'Hay endpoints usando HTTP plano: los datos viajan sin cifrar por WiFi o datos móviles y son interceptables (ataque man-in-the-middle). Migrar todo a HTTPS.'
          : 'Todos los endpoints detectados usan HTTPS.',
      reports,
    };
  }

  private async checkUrl(rawUrl: string): Promise<HostReport> {
    let urlObj: URL;
    try {
      urlObj = new URL(rawUrl);
    } catch {
      return {
        url: rawUrl,
        host: '',
        protocol: '',
        reachable: false,
        insecureProtocol: false,
        error: 'URL malformada',
      };
    }

    const host = urlObj.hostname;
    const protocol = urlObj.protocol.replace(':', '');
    const port = urlObj.port ? Number(urlObj.port) : protocol === 'https' ? 443 : 80;
    const report: HostReport = {
      url: rawUrl,
      host,
      protocol,
      reachable: false,
      insecureProtocol: protocol === 'http',
    };

    // 1. Resolución DNS
    try {
      const t0 = Date.now();
      await dnsLookup(host);
      report.dnsMs = Date.now() - t0;
    } catch (err: any) {
      report.error = `DNS no resuelve: ${err.message}`;
      return report;
    }

    // 2. Conexión TCP cruda (simula si el host es alcanzable por red, sin importar HTTP)
    try {
      report.tcpConnectMs = await this.measureTcpConnect(host, port);
    } catch (err: any) {
      report.error = `No se pudo conectar por TCP al puerto ${port}: ${err.message}`;
      return report;
    }

    // 3. Handshake TLS si es HTTPS (detecta certificados vencidos/mal configurados)
    if (protocol === 'https') {
      try {
        report.tlsHandshakeMs = await this.measureTlsHandshake(host, port);
      } catch (err: any) {
        report.error = `Fallo handshake TLS: ${err.message}`;
      }
    }

    // 4. Request HTTP real (latencia y status code)
    try {
      const t0 = Date.now();
      const res = await axios.get(rawUrl, {
        timeout: 8000,
        validateStatus: () => true,
        maxRedirects: 3,
      });
      report.httpMs = Date.now() - t0;
      report.httpStatus = res.status;
      report.reachable = true;
    } catch (err: any) {
      report.error = report.error || `Request HTTP falló: ${err.message}`;
    }

    return report;
  }

  private measureTcpConnect(host: string, port: number): Promise<number> {
    return new Promise((resolve, reject) => {
      const t0 = Date.now();
      const socket = net.createConnection({ host, port, timeout: 6000 });
      socket.on('connect', () => {
        const ms = Date.now() - t0;
        socket.end();
        resolve(ms);
      });
      socket.on('timeout', () => {
        socket.destroy();
        reject(new Error('timeout'));
      });
      socket.on('error', (err) => reject(err));
    });
  }

  private measureTlsHandshake(host: string, port: number): Promise<number> {
    return new Promise((resolve, reject) => {
      const t0 = Date.now();
      const socket = tls.connect({ host, port, servername: host, timeout: 6000 }, () => {
        const ms = Date.now() - t0;
        socket.end();
        resolve(ms);
      });
      socket.on('timeout', () => {
        socket.destroy();
        reject(new Error('timeout'));
      });
      socket.on('error', (err) => reject(err));
    });
  }

  /**
   * Estado real de WiFi/Bluetooth de un dispositivo/emulador Android conectado por ADB.
   * Requiere tener Android Platform Tools (adb) instalado y en el PATH, y un dispositivo/emulador
   * corriendo. Si no está disponible, devuelve un aviso claro en vez de romper.
   */
  async deviceRadioStatus() {
    try {
      await execAsync('adb version');
    } catch {
      return {
        adbAvailable: false,
        message:
          'adb no está instalado o no está en el PATH. Instalá Android Platform Tools para poder consultar el estado real de WiFi/Bluetooth de un emulador o dispositivo conectado.',
      };
    }

    try {
      const { stdout: devices } = await execAsync('adb devices');
      const connected = devices
        .split('\n')
        .slice(1)
        .map((l) => l.trim())
        .filter((l) => l && l.endsWith('device'));

      if (connected.length === 0) {
        return {
          adbAvailable: true,
          deviceConnected: false,
          message: 'adb está instalado pero no hay ningún emulador/dispositivo conectado.',
        };
      }

      const [wifi, bluetooth, dataNetwork] = await Promise.all([
        this.safeExec('adb shell settings get global wifi_on'),
        this.safeExec('adb shell settings get global bluetooth_on'),
        this.safeExec('adb shell settings get global mobile_data'),
      ]);

      return {
        adbAvailable: true,
        deviceConnected: true,
        wifiEnabled: wifi.trim() === '1',
        bluetoothEnabled: bluetooth.trim() === '1',
        mobileDataEnabled: dataNetwork.trim() === '1',
      };
    } catch (err: any) {
      return { adbAvailable: true, error: err.message };
    }
  }

  private async safeExec(cmd: string): Promise<string> {
    try {
      const { stdout } = await execAsync(cmd);
      return stdout;
    } catch {
      return '';
    }
  }
}
