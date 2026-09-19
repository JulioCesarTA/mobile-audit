/**
 * Bypass genérico de certificate/SSL pinning para apps Android, pensado para poder
 * interceptar su tráfico HTTPS con mitmproxy/Burp aunque la app intente bloquearlo.
 *
 * Uso (requiere frida-server corriendo en el dispositivo/emulador, ver README):
 *   frida -U -f com.tu.paquete -l frida-scripts/ssl-pinning-bypass.js --no-pause
 *
 * Cubre las técnicas de pinning más comunes en apps Android reales:
 * javax.net.ssl.X509TrustManager custom, OkHttp CertificatePinner, y TrustManagerFactory.
 * No es exhaustivo (apps con pinning nativo en C/C++ vía OpenSSL necesitan hooks aparte),
 * pero cubre el 90% de los casos hechos con librerías estándar de Android/OkHttp.
 */

// Desde Frida 16+, el puente Java ya no es un global automático: hay que importarlo y
// empaquetar el script con frida-compile (ver package.json / npm run build en esta carpeta).
import Java from 'frida-java-bridge';

setTimeout(function () {
  Java.perform(function () {
    console.log('[*] Iniciando bypass de SSL pinning...');

    // 1. TrustManager custom que valida certificados: lo reemplazamos por uno que confía en todo.
    try {
      var TrustManager = Java.registerClass({
        name: 'com.mobileaudit.TrustAllManager',
        implements: [Java.use('javax.net.ssl.X509TrustManager').class],
        methods: {
          checkClientTrusted: function () {},
          checkServerTrusted: function () {},
          getAcceptedIssuers: function () {
            return [];
          },
        },
      });

      var SSLContext = Java.use('javax.net.ssl.SSLContext');
      SSLContext.init.overload(
        '[Ljavax.net.ssl.KeyManager;',
        '[Ljavax.net.ssl.TrustManager;',
        'java.security.SecureRandom',
      ).implementation = function (keyManager, trustManager, secureRandom) {
        console.log('[+] SSLContext.init() interceptado: forzando TrustManager permisivo.');
        this.init(keyManager, [TrustManager.$new()], secureRandom);
      };
    } catch (e) {
      console.log('[-] No se pudo hookear SSLContext: ' + e);
    }

    // 2. OkHttp3 CertificatePinner.check(): la librería HTTP más usada en apps Android modernas.
    try {
      var CertificatePinner = Java.use('okhttp3.CertificatePinner');
      CertificatePinner.check.overload('java.lang.String', 'java.util.List').implementation = function (hostname) {
        console.log('[+] okhttp3.CertificatePinner.check() bypaseado para: ' + hostname);
      };
    } catch (e) {
      console.log('[-] OkHttp3 CertificatePinner no encontrado (la app puede no usarlo): ' + e);
    }

    // 3. TrustManagerImpl.verifyChain (Android nativo, usado internamente por HttpsURLConnection)
    try {
      var TrustManagerImpl = Java.use('com.android.org.conscrypt.TrustManagerImpl');
      TrustManagerImpl.verifyChain.implementation = function (untrustedChain) {
        console.log('[+] TrustManagerImpl.verifyChain() bypaseado.');
        return untrustedChain;
      };
    } catch (e) {
      console.log('[-] TrustManagerImpl no encontrado: ' + e);
    }

    console.log('[*] Bypass de SSL pinning instalado. Configurá el proxy (mitmproxy/Burp) y usá la app.');
  });
}, 0);
