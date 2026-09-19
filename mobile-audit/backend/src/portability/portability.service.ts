import { Injectable } from '@nestjs/common';
import { ApkService } from '../apk/apk.service';

// Tabla aproximada de versión de SDK -> nombre de Android y adopción relativa.
// (valores orientativos, sirven para dar contexto, no para precisión estadística exacta)
const SDK_TABLE: Record<number, string> = {
  21: 'Android 5.0 (Lollipop)',
  22: 'Android 5.1 (Lollipop)',
  23: 'Android 6.0 (Marshmallow)',
  24: 'Android 7.0 (Nougat)',
  25: 'Android 7.1 (Nougat)',
  26: 'Android 8.0 (Oreo)',
  27: 'Android 8.1 (Oreo)',
  28: 'Android 9 (Pie)',
  29: 'Android 10',
  30: 'Android 11',
  31: 'Android 12',
  32: 'Android 12L',
  33: 'Android 13',
  34: 'Android 14',
  35: 'Android 15',
};

const COMMON_ARCHS = ['armeabi-v7a', 'arm64-v8a', 'x86', 'x86_64'];

// Contexto cualitativo de cuán vigente está cada versión de Android hoy (no son cifras oficiales de
// Google, que dejó de publicar el dashboard de distribución; es una categorización orientativa por
// antigüedad para saber si vale la pena seguir soportando esa versión mínima).
function adoptionHint(api: number, currentMax: number): string {
  const gap = currentMax - api;
  if (gap <= 3) return 'ampliamente usada hoy';
  if (gap <= 6) return 'todavía común, sobre todo en gama media/baja';
  if (gap <= 10) return 'en fuerte declive, minoría de dispositivos activos';
  return 'prácticamente extinta entre dispositivos activos';
}

interface Finding {
  level: 'info' | 'warning' | 'risk';
  area: string;
  message: string;
}

interface OsMatrixRow {
  api: number;
  name: string;
  installable: boolean;
  testedByTargetSdk: boolean;
  adoption: string;
  note: string;
}

@Injectable()
export class PortabilityService {
  constructor(private readonly apkService: ApkService) {}

  analyze(apkId: string) {
    const apk = this.apkService.get(apkId);
    const manifest = apk.manifest || {};
    const findings: Finding[] = [];

    const minSdk = Number(manifest?.usesSdk?.minSdkVersion ?? manifest?.minSdkVersion ?? NaN);
    const targetSdk = Number(manifest?.usesSdk?.targetSdkVersion ?? manifest?.targetSdkVersion ?? NaN);

    if (!isNaN(minSdk)) {
      findings.push({
        level: minSdk <= 21 ? 'warning' : 'info',
        area: 'Compatibilidad de versión Android',
        message: `minSdkVersion=${minSdk} (${SDK_TABLE[minSdk] || 'versión no catalogada'}). ${
          minSdk <= 21
            ? 'Soporta dispositivos muy viejos: buena cobertura pero probablemente sin parches de seguridad del SO.'
            : 'Rango de compatibilidad razonable.'
        }`,
      });
    } else {
      findings.push({ level: 'warning', area: 'Compatibilidad de versión Android', message: 'No se pudo determinar minSdkVersion desde el manifest.' });
    }

    if (!isNaN(targetSdk)) {
      const currentMax = Math.max(...Object.keys(SDK_TABLE).map(Number));
      findings.push({
        level: targetSdk < currentMax - 3 ? 'risk' : 'info',
        area: 'targetSdkVersion',
        message: `targetSdkVersion=${targetSdk} (${SDK_TABLE[targetSdk] || 'no catalogada'}). ${
          targetSdk < currentMax - 3
            ? 'Muy desactualizado respecto al último Android: Google Play puede rechazar o limitar la publicación, y la app pierde protecciones de seguridad modernas del sistema.'
            : 'Apunta a una versión reciente de Android.'
        }`,
      });
    }

    // Arquitecturas nativas
    const archs = apk.architectures || [];
    if (archs.length === 0) {
      findings.push({
        level: 'info',
        area: 'Arquitecturas nativas',
        message: 'La app no incluye librerías nativas (.so): es 100% Java/Kotlin/bytecode, por lo tanto corre igual en cualquier arquitectura de CPU sin recompilar.',
      });
    } else {
      const missing = COMMON_ARCHS.filter((a) => !archs.includes(a));
      findings.push({
        level: missing.includes('arm64-v8a') ? 'risk' : missing.length > 0 ? 'warning' : 'info',
        area: 'Arquitecturas nativas',
        message: `Arquitecturas incluidas: ${archs.join(', ')}. ${
          missing.length > 0
            ? `Faltan: ${missing.join(', ')}. Los dispositivos con esas arquitecturas no podrán instalar o correr correctamente los componentes nativos.`
            : 'Cubre todas las arquitecturas comunes de dispositivos Android actuales.'
        }`,
      });
    }

    // Features de hardware requeridas (afecta qué dispositivos pueden ni siquiera instalar la app)
    const usesFeatures: any[] = manifest.usesFeatures || manifest.uses_feature || [];
    if (Array.isArray(usesFeatures) && usesFeatures.length > 0) {
      for (const feat of usesFeatures) {
        const name = typeof feat === 'string' ? feat : feat?.name;
        const required = typeof feat === 'object' ? feat?.required !== false : true;
        if (!name) continue;
        if (/bluetooth|wifi|camera|nfc|telephony|sensor/i.test(name)) {
          findings.push({
            level: required ? 'warning' : 'info',
            area: 'Requisitos de hardware',
            message: `Declara <uses-feature android:name="${name}" required="${required}">. ${
              required
                ? 'Al ser obligatoria, Google Play (y el propio Android) impiden instalar la app en dispositivos sin ese hardware, reduciendo portabilidad.'
                : 'Es opcional: la app se adapta a dispositivos sin ese hardware, buena práctica de portabilidad.'
            }`,
          });
        }
      }
    }

    // Permisos relacionados a conectividad (cruce con el módulo de Conectividad)
    const permissions: string[] = (manifest.usesPermissions || manifest.uses_permission || []).map((p: any) =>
      typeof p === 'string' ? p : p?.name,
    ).filter(Boolean);

    const connectivityPerms = permissions.filter((p) =>
      /BLUETOOTH|WIFI|NETWORK|INTERNET|NFC|DATA/i.test(p),
    );
    findings.push({
      level: 'info',
      area: 'Permisos de conectividad declarados',
      message: connectivityPerms.length
        ? `La app declara: ${connectivityPerms.join(', ')}.`
        : 'La app no declara permisos explícitos de red/Bluetooth (puede que solo use INTERNET implícito o no tenga conectividad).',
    });

    // Tamaño del APK
    const sizeMb = apk.sizeBytes / (1024 * 1024);
    findings.push({
      level: sizeMb > 150 ? 'warning' : 'info',
      area: 'Tamaño del APK',
      message: `${sizeMb.toFixed(1)} MB. ${
        sizeMb > 150
          ? 'APKs muy grandes fallan la instalación en dispositivos con poco almacenamiento libre o en redes móviles lentas/limitadas.'
          : 'Tamaño razonable para instalar en la mayoría de dispositivos y redes.'
      }`,
    });

    const riskCount = findings.filter((f) => f.level === 'risk').length;
    const warningCount = findings.filter((f) => f.level === 'warning').length;
    const score = Math.max(0, 100 - riskCount * 25 - warningCount * 10);

    const osMatrix = this.buildOsMatrix(minSdk, targetSdk);

    return {
      apkId,
      package: manifest.package,
      versionName: manifest.versionName,
      score,
      summary: `${riskCount} riesgo(s) de portabilidad, ${warningCount} advertencia(s).`,
      findings,
      osMatrix,
      architectureMatrix: this.buildArchitectureMatrix(archs),
    };
  }

  /**
   * Compatibilidad real contra CADA versión de Android conocida, no solo min/target.
   * "Instalable" depende únicamente de minSdkVersion (así decide PackageManager si deja instalar).
   * "Probada por el desarrollador" depende de targetSdkVersion: por debajo de ese número, Android
   * aplica modo de compatibilidad; por encima, el sistema aplica sus comportamientos más nuevos
   * igual, pero el desarrollador nunca los probó explícitamente.
   */
  private buildOsMatrix(minSdk: number, targetSdk: number): OsMatrixRow[] {
    const apis = Object.keys(SDK_TABLE).map(Number).sort((a, b) => a - b);
    const currentMax = Math.max(...apis);
    return apis.map((api) => {
      const installable = !isNaN(minSdk) ? api >= minSdk : true;
      const testedByTargetSdk = !isNaN(targetSdk) ? api <= targetSdk : false;
      let note: string;
      if (!installable) {
        note = 'No instalable: el sistema operativo rechaza la app por quedar por debajo de minSdkVersion.';
      } else if (testedByTargetSdk) {
        note = 'Instalable y dentro del rango que el desarrollador declaró soportar.';
      } else {
        note =
          'Instalable, pero el desarrollador no la testeó contra este Android: el sistema aplica sus restricciones más nuevas igual (permisos en runtime, límites de background, etc.) sin que la app las haya validado.';
      }
      return {
        api,
        name: SDK_TABLE[api],
        installable,
        testedByTargetSdk,
        adoption: adoptionHint(api, currentMax),
        note,
      };
    });
  }

  private buildArchitectureMatrix(archs: string[]) {
    const profiles = [
      { arch: 'armeabi-v7a', device: 'Gama baja/media, dispositivos de 32 bits (2012-2018 aprox.)' },
      { arch: 'arm64-v8a', device: 'La inmensa mayoría de celulares actuales' },
      { arch: 'x86', device: 'Emuladores viejos, algunos tablets Intel' },
      { arch: 'x86_64', device: 'Chromebooks y emuladores modernos' },
    ];
    if (archs.length === 0) {
      return profiles.map((p) => ({ ...p, supported: true, note: 'Sin código nativo: corre igual en todos.' }));
    }
    return profiles.map((p) => ({
      ...p,
      supported: archs.includes(p.arch),
      note: archs.includes(p.arch) ? 'Incluida en el APK.' : 'No incluida: la app no corre (o Play Store no la ofrece) en este perfil.',
    }));
  }
}
